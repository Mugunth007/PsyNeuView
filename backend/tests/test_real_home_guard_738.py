"""The e2e harness's guard against writes under the real home (#738).

``app.services.real_home_guard`` installs an audit hook, which can't be
removed, so each check runs in a fresh Python process. The folder standing
in for the real ``~/.psyneuview`` is a temporary one.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

from app.services import clone_manager, pnl_source_guard, real_home_guard

BACKEND = Path(__file__).resolve().parents[1]

_SCRIPT = textwrap.dedent(
    """
    import json, os, shutil, sys
    from pathlib import Path
    from app.services import real_home_guard
    armed = real_home_guard.install()
    forbidden, outside = Path(sys.argv[1]), Path(sys.argv[2])
    out = {"armed": armed}

    def attempt(name, fn):
        try:
            fn()
            out[name] = "done"
        except PermissionError:
            out[name] = "refused"
        except OSError as e:
            out[name] = type(e).__name__

    attempt("write_new", lambda: open(forbidden / "new.json", "w").close())
    attempt("append", lambda: open(forbidden / "kept.txt", "a").close())
    attempt("os_open", lambda: os.close(os.open(forbidden / "fd.txt", os.O_WRONLY | os.O_CREAT)))
    attempt("mkdir", lambda: (forbidden / "sub").mkdir())
    attempt("remove", lambda: os.remove(forbidden / "kept.txt"))
    attempt("rename_in", lambda: os.replace(outside / "mine.txt", forbidden / "moved.txt"))
    attempt("rmtree", lambda: shutil.rmtree(forbidden))
    attempt("read", lambda: open(forbidden / "kept.txt").read())
    attempt("write_outside", lambda: open(outside / "fine.txt", "w").close())
    print(json.dumps(out))
    """
)


def _run(tmp_path: Path, forbidden_env: str | None) -> tuple[dict, Path, Path, Path]:
    forbidden = tmp_path / "real-home" / ".psyneuview"
    forbidden.mkdir(parents=True)
    (forbidden / "kept.txt").write_text("the user's\n")
    outside = tmp_path / "temp-home"
    outside.mkdir()
    (outside / "mine.txt").write_text("test's\n")
    log = tmp_path / "violations.jsonl"
    env = {k: v for k, v in os.environ.items() if not k.startswith("PSYNEUVIEW_TEST_FORBIDDEN")}
    env["PYTHONPATH"] = str(BACKEND)
    if forbidden_env is not None:
        env[real_home_guard.FORBIDDEN_ENV] = forbidden_env.format(forbidden=forbidden)
        env[real_home_guard.LOG_ENV] = str(log)
    done = subprocess.run([sys.executable, "-c", _SCRIPT, str(forbidden), str(outside)],
                          capture_output=True, text=True, env=env, cwd=str(BACKEND), timeout=60)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout.strip().splitlines()[-1]), forbidden, outside, log


def test_every_kind_of_write_under_the_folder_is_refused_and_logged(tmp_path):
    out, forbidden, outside, log = _run(tmp_path, "{forbidden}")
    assert out["armed"] is True
    for kind in ("write_new", "append", "os_open", "mkdir", "remove", "rename_in", "rmtree"):
        assert out[kind] == "refused", (kind, out)
    # Reading is untouched, and so is everything outside the folder.
    assert out["read"] == "done"
    assert out["write_outside"] == "done"
    # Nothing in the folder changed.
    assert sorted(p.name for p in forbidden.iterdir()) == ["kept.txt"]
    assert (forbidden / "kept.txt").read_text() == "the user's\n"
    assert (outside / "mine.txt").exists()
    # Each attempt is logged, with where it came from, for the teardown to report.
    lines = [json.loads(line) for line in log.read_text().splitlines()]
    assert len(lines) >= 7
    assert all(line["path"].startswith(str(forbidden)) for line in lines)
    assert all(line["stack"] for line in lines)


def test_unset_means_off(tmp_path):
    out, forbidden, _outside, log = _run(tmp_path, None)
    assert out["armed"] is False
    assert out["write_new"] == "done"
    assert not log.exists()


def test_a_file_can_be_named_as_well_as_a_folder(tmp_path):
    # The harness names ~/.psyneuview.json too: a file, not a folder.
    target = tmp_path / ".psyneuview.json"
    target.write_text("{}")
    roots = real_home_guard.forbidden_roots(f"{target}{os.pathsep}{tmp_path / 'x'}")
    assert real_home_guard.is_forbidden(target, roots)
    assert not real_home_guard.is_forbidden(tmp_path / ".psyneuview.json.tmp", roots)
    assert real_home_guard.is_forbidden(tmp_path / "x" / "y", roots)
    assert not real_home_guard.is_forbidden(tmp_path / "xy", roots)
    assert not real_home_guard.is_forbidden(3, roots)  # a file descriptor


def test_the_server_and_every_model_worker_arm_it():
    main = (BACKEND / "app" / "main.py").read_text()
    assert main.index("real_home_guard.install()") < main.index("from app.api.routes import router")
    worker = (BACKEND / "app" / "services" / "sandbox_worker.py").read_text()
    block = worker[worker.rindex('if __name__ == "__main__":'):]
    assert block.split("\n")[1].strip() == "_arm_real_home_guard()"


def test_a_readonly_managed_copy_is_github_s_not_the_user_s(tmp_path, monkeypatch):
    # The harness's temporary home makes clone_root() an empty folder; the
    # real managed copy, named read-only, is still a managed copy (#738).
    monkeypatch.setenv("PSYNEUVIEW_CLONE_ROOT", str(tmp_path / "temp-home-sources"))
    real_sources = tmp_path / "real-sources"
    copy = real_sources / "PsyNeuLink-PrincetonUniversity"
    copy.mkdir(parents=True)
    assert not clone_manager.is_managed_path(copy)
    monkeypatch.setenv(clone_manager.READONLY_CLONE_ROOT_ENV, str(real_sources))
    assert clone_manager.is_managed_path(copy)
    assert clone_manager.managed_root_of(copy / "psyneulink") == real_sources
    assert not clone_manager.is_managed_path(tmp_path / "elsewhere")
    # Nothing that writes uses it: clones still go under clone_root().
    assert clone_manager.clone_path_for("PrincetonUniversity/PsyNeuLink").parent == tmp_path / "temp-home-sources"

    url = copy.as_uri()

    class Dist:
        def read_text(self, name):
            return json.dumps({"url": url, "dir_info": {"editable": True}})

    monkeypatch.setattr(pnl_source_guard.settings_info, "active_psyneulink_package_dir", lambda: copy / "psyneulink")
    monkeypatch.setattr(pnl_source_guard.settings_info, "distribution", lambda name: Dist())
    assert pnl_source_guard.active_kind() == "github"
    monkeypatch.delenv(clone_manager.READONLY_CLONE_ROOT_ENV)
    assert pnl_source_guard.active_kind() == "local"
