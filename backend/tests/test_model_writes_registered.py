"""Every app-side write of a model file tells the file watcher (#450).

The watcher decides "outside edit or our own echo?" by comparing the file's
content with what the app last told it it wrote. A write that skips
``write_model_source`` doesn't tell it, so a window already watching the file
hears PsyNeuView's own write as an outside change: a needless reload and an
"edited outside PsyNeuView" notice. Opening a model that uses
``from psyneulink import *`` did exactly that, because the conversion to
``import psyneulink as pnl`` was written with a plain ``write_text``.

Two tests:

- a guard that reads the backend's code and fails on any direct file write
  that is not on the list below of writes known not to be a model file, so a
  new model write has to go through ``write_model_source`` (or be added here
  with a reason a reviewer can check);
- the case that was broken: a watched star-import model, opened, sends no
  ``file_changed``.
"""

from __future__ import annotations

import ast
import threading
import time
from pathlib import Path

from app.api import ws as ws_module

APP_DIR = Path(__file__).resolve().parent.parent / "app"

# (file, function, kind of write) -> why it is not a write of a model file.
# A write of a model's own source must go through write_model_source instead.
NOT_MODEL_WRITES: dict[tuple[str, str, str], str] = {
    # The AI assistant (#179): its own state, never a model's source written
    # around the watcher. A model file it writes goes through
    # write_model_source(write=...) with its atomic rename (files.py).
    # The e2e harness's real-home guard (#738): its log of refused writes, in
    # the run's temporary folder, and its probe, which is refused before it
    # writes (and aims into a folder that doesn't exist).
    ("services/real_home_guard.py", "_record", "open"): "the guard's log of refused writes, in the test run's temporary folder",
    ("api/test_routes.py", "real_home_guard_for_test", "open"): "the guard's probe, refused before anything is written",
    ("api/assistant_mcp_routes.py", "mcp_client", "Path.touch"): "a call to mcp_link.touch (the client's last-seen time), not a file",
    ("services/assistant/files.py", "_keep_previous", "open"): "a kept previous version, in the assistant's state folder",
    ("services/assistant/files.py", "_keep_previous", "write_text"): "the kept version's origin.txt, in the assistant's state folder",
    ("services/assistant/files.py", "_write_model_file", "open"): "the temporary file beside the target; the rename into place goes through write_model_source(write=...)",
    ("services/assistant/files.py", "_write_model_file", "os.rename"): "the rename itself, the `write` handed to write_model_source",
    ("services/assistant/mcp_discovery.py", "write", "os.replace"): "the MCP discovery file (mcp-backend.json)",
    ("services/assistant/guard_integrity.py", "write_manifest", "write_text"): "the guard modules' hash list (guard_hashes.json), a developer command (#560)",
    ("services/trained_weights.py", "save", "write_bytes"): "the trained-weights sidecar, not model source (#672)",
    ("services/trained_weights.py", "save", "write_text"): "the trained-weights sidecar, not model source (#672)",
    ("services/assistant/review.py", "_note_written", "write_text"): "the assistant's 'has written files' marker",
    ("services/assistant/review.py", "_save", "os.replace"): "the review state (assistant-review.json)",
    ("services/assistant/review.py", "_save", "write_text"): "the review state (assistant-review.json)",
    ("services/os_sandbox.py", "_mark_paths", "open"): "the OS sandbox's run and control marks, in its scratch folder (#311)",
    ("services/os_sandbox.py", "policy", "open"): "a task's mark file, in the sandbox's scratch folder (#311)",
    ("services/os_sandbox_apply.py", "probe", "open"): "the sandbox probe's test files, in a temporary folder (#311)",
    # The one sanctioned direct write: write_model_source tells the watcher
    # first, then writes through write_text_atomically (#490).
    ("services/file_writer.py", "write_text_atomically", "open"): "the helper itself",
    ("services/file_writer.py", "write_text_atomically", "os.replace"): "the helper itself",
    ("services/file_writer.py", "write_text_atomically", "write_text"): "the helper itself",
    # Sidecars and other files that sit beside a model, never the model.
    ("api/routes.py", "load_model", "shutil.copy2"): "backup of a star-import model, beside it",
    ("api/routes.py", "save_sidecar", "write_text"): "layout or labels sidecar",
    ("api/routes.py", "save_copy", "write_bytes"): "a .pnlproject bundle (zip), not .py",
    ("api/routes.py", "save_copy", "write_text"): "an MDF export (.json/.yaml), not .py",
    ("api/routes.py", "save_project", "write_text"): "a project manifest.json",
    ("api/routes.py", "load_reference_model", "shutil.copy2"): "seeds layout sidecars beside a working copy",
    ("api/routes.py", "reset_demo", "shutil.copyfile"): "an example's element-names sidecar (.elements.yaml), beside its working copy (#543)",
    ("services/bundle.py", "write_bundle", "write_bytes"): "a .pnlproject bundle (zip), not .py",
    ("services/bundle.py", "write_bundle", "os.replace"): "a .pnlproject bundle (zip), not .py",
    ("services/bundle.py", "extract_bundle", "write_text"): "a bundle's manifest.json beside its working copy",
    ("services/converter.py", "convert_to_standard_format", "shutil.copy2"): "backup of the model, beside it",
    ("services/labels.py", "save_labels", "write_text"): "labels sidecar",
    ("services/layout.py", "save_layout", "write_text"): "layout sidecar",
    ("services/layout.py", "stamp_demo_origin", "write_text"): "layout sidecar",
    ("services/sidecar_copy.py", "_copy_layout", "shutil.copyfile"): "layout sidecar",
    ("services/sidecar_copy.py", "_copy_layout", "write_text"): "layout sidecar",
    ("services/sidecar_copy.py", "_copy_index", "shutil.copyfile"): "sidecar index",
    ("services/sidecar_copy.py", "_copy_index", "write_text"): "sidecar index",
    ("services/sidecar_copy.py", "apply", "shutil.copyfile"): "other sidecars of a model",
    ("services/sidecar_index.py", "save_index", "write_text"): "sidecar index",
    ("services/sidecar_index.py", "create_variant", "write_text"): "layout or labels variant",
    ("services/sidecar_index.py", "duplicate_variant", "write_text"): "layout or labels variant",
    ("services/sidecar_index.py", "rename_variant", "write_text"): "layout or labels variant",
    # #524: the answer to "use the updated reference layout?", and the layout
    # sidecars it writes (the updated layout, and the user's kept as a variant).
    ("services/reference_layout.py", "_record", "write_text"): "layout-update answers file",
    ("services/reference_layout.py", "answer", "write_text"): "layout sidecar and its kept variant",
    ("services/working_copies.py", "adopt_renamed_working_copy", "write_text"): "sidecar index",
    # Renames a working copy kept under a reference model's old name to its
    # new name, only when nothing has the new name yet: a new path that no
    # window is watching, and the same content (#422).
    ("services/working_copies.py", "adopt_renamed_working_copy", "Path.rename"): "rename to a new, unwatched path",
    ("services/sidecar_placement.py", "migrate", "Path.replace"): "moves a model's sidecars, never the model",
    # Scratch files the app reads back once and deletes.
    ("api/routes.py", "import_mdf", "tempfile.NamedTemporaryFile"): "uploaded MDF, read back and deleted",
    ("services/file_types.py", "classify_upload", "tempfile.NamedTemporaryFile"): "uploaded file, classified and deleted",
    # A preview is a scratch copy the sandbox runs; no window watches it.
    ("services/preview.py", "write_preview", "write_text"): "scratch preview, never watched",
    ("services/preview.py", "sync_preview", "write_text"): "scratch preview, never watched",
    # Moving a whole folder to a new place: new paths, not an open model's.
    ("services/managed_layouts.py", "_copy_file", "shutil.copy2"): "folder move",
    ("services/project_folder.py", "_copy_file", "shutil.copy2"): "folder move",
    ("services/working_copies.py", "_copy_file", "shutil.copy2"): "folder move",
    # Checkpoints (#722): the store's own files, under ~/.psyneuview/checkpoints,
    # never in the project folder and never a model.
    ("services/checkpoints.py", "_write_atomic", "open"): "a checkpoint blob or index, in the checkpoint store",
    ("services/checkpoints.py", "_write_atomic", "os.replace"): "a checkpoint blob or index, in the checkpoint store",
    ("services/checkpoints.py", "_adopt_moved", "Path.rename"): "a model's checkpoint folder following the model",
    # The diary (#616): its own folder, never beside a model.
    ("services/notebook.py", "_append", "open"): "a diary entry, appended to its session file in the notebook folder",
    ("services/notebook.py", "_write_active", "write_text"): "the diary's active-session marker, in the notebook folder",
    ("services/notebook.py", "_write_active", "os.replace"): "the diary's active-session marker, in the notebook folder",
    # A course session's hand-in (#741): a .zip where the student chose, never a model.
    ("services/course_handin.py", "save_to", "write_bytes"): "the hand-in zip, where the student chose to save it",
    ("services/course_handin.py", "save_to", "os.replace"): "the hand-in zip, where the student chose to save it",
    ("services/checkpoints.py", "follow_move", "Path.rename"): "a model's checkpoint folder following the model",
    # App state, settings, logs and caches.
    ("services/activity_log.py", "start_launch", "shutil.move"): "activity log",
    ("services/activity_log.py", "_trim", "write_bytes"): "activity log",
    ("services/activity_log.py", "_trim", "os.replace"): "activity log",
    ("services/activity_log.py", "remove_kinds", "write_text"): "activity log",
    ("services/activity_log.py", "remove_kinds", "os.replace"): "activity log",
    ("services/app_settings.py", "_write_config_atomic", "open"): "settings file",
    ("services/app_settings.py", "_write_config_atomic", "tempfile.mkstemp"): "settings file",
    ("services/app_config.py", "migrate_legacy_config", "Path.rename"): "settings file, renamed once",
    ("services/app_config.py", "migrate_legacy_config", "Path.symlink_to"): "settings file, renamed once",
    ("services/app_settings.py", "_write_config_atomic", "os.replace"): "settings file",
    ("services/checkout_updates.py", "_write_config_atomic", "open"): "settings file",
    ("services/checkout_updates.py", "_write_config_atomic", "tempfile.mkstemp"): "settings file",
    ("services/checkout_updates.py", "_write_config_atomic", "os.replace"): "settings file",
    ("services/file_history.py", "_write_config_atomic", "open"): "settings file",
    ("services/file_history.py", "_write_config_atomic", "tempfile.mkstemp"): "settings file",
    ("services/file_history.py", "_write_config_atomic", "os.replace"): "settings file",
    ("services/source_history.py", "_write_config_atomic", "open"): "settings file",
    ("services/source_history.py", "_write_config_atomic", "tempfile.mkstemp"): "settings file",
    ("services/source_history.py", "_write_config_atomic", "os.replace"): "settings file",
    ("services/pnl_updates.py", "_write_config_atomic", "open"): "settings file",
    ("services/pnl_updates.py", "_write_config_atomic", "tempfile.mkstemp"): "settings file",
    ("services/pnl_updates.py", "_write_config_atomic", "os.replace"): "settings file",
    ("services/examples_status.py", "_write_entries", "write_text"): "examples status cache",
    ("services/examples_status.py", "_write_entries", "os.replace"): "examples status cache",
    ("services/pnl_releases.py", "_write_disk_copy", "write_text"): "release list cache",
    ("services/clone_manager.py", "mark_installed", "write_text"): "install marker",
    ("services/install_manager.py", "_mark_local_installed", "write_text"): "install marker",
    ("services/install_manager.py", "_move_download_into_place", "Path.rename"): "a PsyNeuLink download",
    # A developer command-line tool, run by hand, not by the app.
    ("services/test_extractor.py", "_cli", "write_text"): "developer command-line tool",
}


def _write_kind(call: ast.Call) -> str | None:
    """The kind of file write ``call`` makes, or None if it makes none."""
    func = call.func
    mode_arg = 1
    if isinstance(func, ast.Attribute):
        if func.attr in ("write_text", "write_bytes"):
            return func.attr
        owner = func.value.id if isinstance(func.value, ast.Name) else None
        if owner == "shutil" and func.attr in ("copy", "copy2", "copyfile", "copytree", "move"):
            return f"shutil.{func.attr}"
        if owner == "os" and func.attr in ("replace", "rename"):
            return f"os.{func.attr}"
        if owner == "tempfile" and func.attr in ("NamedTemporaryFile", "mkstemp"):
            return f"tempfile.{func.attr}"
        # Path methods that put a file at a path. ``str.replace`` takes two
        # arguments, so a one-argument ``.replace(dest)`` is a Path's.
        if owner not in ("os", "shutil") and len(call.args) + len(call.keywords) == 1:
            if func.attr in ("rename", "replace", "symlink_to", "hardlink_to"):
                return f"Path.{func.attr}"
        if func.attr == "touch" and owner not in ("os", "shutil"):
            return "Path.touch"
        if not (owner == "os" and func.attr == "fdopen"):
            return None
    elif not (isinstance(func, ast.Name) and func.id == "open"):
        return None
    mode = None
    if len(call.args) > mode_arg and isinstance(call.args[mode_arg], ast.Constant):
        mode = call.args[mode_arg].value
    for kw in call.keywords:
        if kw.arg == "mode" and isinstance(kw.value, ast.Constant):
            mode = kw.value.value
    if isinstance(mode, str) and any(ch in mode for ch in "wax+"):
        return "open"
    return None


def _direct_writes() -> dict[tuple[str, str, str], list[int]]:
    found: dict[tuple[str, str, str], list[int]] = {}

    def walk(node: ast.AST, rel: str, function: str) -> None:
        for child in ast.iter_child_nodes(node):
            name = child.name if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)) else function
            if isinstance(child, ast.Call):
                kind = _write_kind(child)
                if kind:
                    found.setdefault((rel, name, kind), []).append(child.lineno)
            walk(child, rel, name)

    for path in sorted(APP_DIR.rglob("*.py")):
        rel = path.relative_to(APP_DIR).as_posix()
        walk(ast.parse(path.read_text()), rel, "<module>")
    return found


def test_every_direct_file_write_is_known_not_to_be_a_model():
    """A new direct write must use write_model_source, or say why it needn't."""
    unknown = {k: v for k, v in _direct_writes().items() if k not in NOT_MODEL_WRITES}
    assert not unknown, (
        "Direct file writes not known to be safe. A write of a model file must "
        "go through file_writer.write_model_source so the file watcher knows "
        "the app wrote it (#450); any other write belongs in NOT_MODEL_WRITES "
        "with its reason:\n"
        + "\n".join(f"  app/{f} {fn}() {kind} line {lines}" for (f, fn, kind), lines in sorted(unknown.items()))
    )


def test_the_known_list_has_no_stale_entries():
    """An entry whose write is gone is dropped, so the list stays honest."""
    stale = set(NOT_MODEL_WRITES) - set(_direct_writes())
    assert not stale, f"NOT_MODEL_WRITES names writes that no longer exist: {sorted(stale)}"


STAR_MODEL = """\
from psyneulink import *

a = TransferMechanism(name='a')
c = Composition(name='c')
c.add_node(a)
"""


def _await_message(socket, wanted: str, limit: int = 5) -> dict:
    for _ in range(limit):
        message = socket.receive_json()
        if message.get("type") == wanted:
            return message
    raise AssertionError(f"no {wanted!r} message within {limit} messages")


def test_opening_a_watched_star_import_model_is_not_an_outside_change(tmp_path, monkeypatch):
    """The case that was broken: a window watches a star-import model, it is
    opened (again), and the app's conversion is heard as an outside edit."""
    from fastapi.testclient import TestClient

    from app.main import app

    heard: list[str] = []
    noticed = threading.Event()
    on_changed = ws_module._on_file_changed

    def noting(path):
        heard.append(path)
        noticed.set()
        on_changed(path)

    monkeypatch.setattr(ws_module, "_on_file_changed", noting)

    model = tmp_path / "star_model.py"
    model.write_text(STAR_MODEL)

    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "watch_file", "filePath": str(model)})
            assert _await_message(socket, "watching")
            # Let the mtime move on from the fixture write.
            time.sleep(0.3)

            response = client.post("/api/model/load", json={"file_path": str(model)})
            assert response.status_code == 200, response.text
            assert "from psyneulink import *" not in model.read_text(), "the model was converted"

            # Past the watcher's 500 ms settle window, with room to spare.
            assert not noticed.wait(2.0), f"the app's own rewrite was heard as an outside change: {heard}"

            # And the watch is still live: a real outside edit is heard.
            model.write_text(model.read_text() + "\nb = pnl.TransferMechanism(name='b')\nc.add_node(b)\n")
            assert noticed.wait(5.0), "an outside edit after opening is still reported"
            assert _await_message(socket, "file_changed")["filePath"] == str(model)
