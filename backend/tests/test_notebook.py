"""The diary (#616): sessions, entries, pause, the save linked to a version,
the capped run summary, Markdown export, hosted mode, and that nothing is
written into the project folder."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import app_settings, checkpoints, notebook

client = TestClient(app)


@pytest.fixture(autouse=True)
def stores(tmp_path, monkeypatch):
    monkeypatch.setenv(notebook.NOTEBOOK_DIR_ENV, str(tmp_path / "notebook"))
    monkeypatch.setenv(checkpoints.CHECKPOINTS_DIR_ENV, str(tmp_path / "checkpoints"))
    monkeypatch.setattr(checkpoints, "run_in_background", False)
    return tmp_path


@pytest.fixture
def model(tmp_path) -> Path:
    p = tmp_path / "proj" / "diary_model.py"
    p.parent.mkdir()
    p.write_text("import psyneulink as pnl\nA = pnl.TransferMechanism(name='A')\n")
    return p


def _entries(session_id: str) -> list[dict]:
    return [r for r in notebook.read_session(session_id)["records"] if r["type"] == "entry"]


def test_off_until_a_session_is_started(model):
    s = client.get("/api/diary").json()
    assert s["available"] is True and s["active"] is None
    r = client.post("/api/diary/entries", json={"kind": "open", "file_path": str(model)}).json()
    assert r == {"recorded": False, "reason": "off"}
    assert not (Path(s["folder"]) / "sessions").exists()


def test_session_records_open_save_run_error_and_note(model):
    started = client.post("/api/diary/start", json={"title": "Stroop tuning", "theme": "attention"}).json()
    sid = started["active"]["id"]
    assert started["active"]["paused"] is False and started["active"]["title"] == "Stroop tuning"
    # A second start is refused while one is recorded.
    assert client.post("/api/diary/start", json={"title": "again"}).status_code == 409

    for body in (
        {"kind": "open", "file_path": str(model)},
        {"kind": "save", "file_path": str(model)},
        {"kind": "run", "file_path": str(model), "summary": {
            "composition": "comp", "num_trials": 2, "execution_mode": "Python",
            "outputs": ["A"], "trials": [[[0.5]], [[0.25]]], "duration_ms": 12,
        }},
        {"kind": "error", "file_path": str(model), "message": "NameError: name 'B' is not defined", "line": 3},
        {"kind": "note", "text": "Gain 2 makes it saturate.", "file_path": str(model)},
    ):
        r = client.post("/api/diary/entries", json=body)
        assert r.status_code == 200 and r.json()["recorded"], r.text

    kinds = [e["kind"] for e in _entries(sid)]
    assert kinds == ["open", "save", "run", "error", "note"]
    assert client.get("/api/diary").json()["active"]["entries"] == 5
    # The note never went anywhere but the diary.
    assert "saturate" in (Path(notebook.sessions_dir()) / f"{sid}.jsonl").read_text()


def test_save_links_a_kept_version_instead_of_a_copy(model):
    # Versions are off: the diary's save is still kept, as a "diary" version.
    assert app_settings.get_checkpoints()["enabled"] is False
    sid = notebook.start("s")["active"]["id"]
    notebook.add_entry("save", {"file_path": str(model)})
    save = _entries(sid)[0]
    got = checkpoints.get(model, save["checkpoint"])
    assert got["source"] == model.read_text() and got["reason"] == "diary" and got["diary"] is True
    # The same code saved again links to the same version.
    notebook.add_entry("save", {"file_path": str(model)})
    assert _entries(sid)[1]["checkpoint"] == save["checkpoint"]
    # The notebook holds no code of its own.
    assert "TransferMechanism" not in (notebook.sessions_dir() / f"{sid}.jsonl").read_text()


def test_pruning_keeps_a_version_a_diary_links_to(model):
    rules = app_settings.get_checkpoints()
    old = {"id": "a", "at": 0.0, "reason": "diary", "name": None, "diary": True, "hash": "h1"}
    other = {"id": "b", "at": 1.0, "reason": "save", "name": None, "hash": "h2"}
    newest = {"id": "c", "at": 2.0, "reason": "save", "name": None, "hash": "h3"}
    kept = checkpoints.plan_prune([old, other, newest], now=10 * 365 * 86400, rules=rules)
    assert [e["id"] for e in kept] == ["a", "c"]


def test_an_editing_version_a_diary_save_reuses_is_pinned(model):
    checkpoints.create(model, model.read_text(), reason="editing")
    notebook.start("s")
    notebook.add_entry("save", {"file_path": str(model)})
    newest = checkpoints.list_checkpoints(model)["checkpoints"][0]
    assert newest["reason"] == "editing" and newest["diary"] is True


def test_pause_records_nothing_and_stop_ends(model):
    sid = notebook.start("s")["active"]["id"]
    assert client.post("/api/diary/pause").json()["active"]["paused"] is True
    r = client.post("/api/diary/entries", json={"kind": "note", "text": "while paused"}).json()
    assert r == {"recorded": False, "reason": "paused"}
    client.post("/api/diary/resume")
    assert client.post("/api/diary/entries", json={"kind": "note", "text": "back"}).json()["recorded"]
    stopped = client.post("/api/diary/stop").json()
    assert stopped["active"] is None and stopped["stopped"] == sid
    assert client.post("/api/diary/entries", json={"kind": "note", "text": "after"}).json()["reason"] == "off"
    events = [r["kind"] for r in notebook.read_session(sid)["records"] if r["type"] == "event"]
    assert events == ["start", "pause", "resume", "stop"]
    assert [e.get("text") for e in _entries(sid)] == ["back"]
    assert client.post("/api/diary/pause").status_code == 409


def test_bad_entries_are_refused(model):
    notebook.start("s")
    assert client.post("/api/diary/entries", json={"kind": "keystroke"}).status_code == 400
    assert client.post("/api/diary/entries", json={"kind": "note", "text": "  "}).status_code == 400
    assert client.post("/api/diary/entries", json={"kind": "open"}).status_code == 400
    assert client.post("/api/diary/start", json={"title": " "}).status_code in (400, 409)
    assert client.get("/api/diary/session", params={"id": "../../etc/passwd"}).status_code == 404


def test_run_summary_is_capped():
    huge = {
        "composition": "ego", "num_trials": 5000, "outputs": [f"o{i}" for i in range(50)],
        "trials": [[[float(j) / 7 for j in range(500)] for _ in range(50)] for _ in range(500)],
        "inputs": {f"in{i}": [[1.0] * 500] * 500 for i in range(50)},
    }
    capped = notebook.cap_run_summary(huge)
    assert len(json.dumps(capped)) <= notebook.MAX_RUN_BYTES
    assert capped["num_trials"] == 5000 and len(capped["outputs"]) == notebook.MAX_OUTPUTS
    assert capped["trials_shown"] <= notebook.MAX_TRIALS


def test_markdown_export(model):
    sid = notebook.start("Stroop: tuning | gain", "attention")["active"]["id"]
    notebook.add_entry("open", {"file_path": str(model)})
    notebook.add_entry("save", {"file_path": str(model)})
    notebook.add_entry("save", {"file_path": str(model)})
    notebook.add_entry("run", {"file_path": str(model), "summary": {
        "composition": "comp", "num_trials": 2, "outputs": ["A | out"], "trials": [[[0.5]], [[0.25]]],
    }})
    notebook.add_entry("error", {"message": "ValueError: bad gain", "line": 4})
    notebook.add_entry("note", {"text": "First line\nsecond line", "source": "spoken", "engine": "Apple speech"})
    out = client.get("/api/diary/export", params={"id": sid}).json()
    md = out["markdown"]
    assert out["filename"].startswith("diary-") and out["filename"].endswith("-stroop-tuning-gain.md")
    assert md.startswith("# Stroop: tuning | gain\n")
    assert "theme: attention" in md and "still recording" in md
    assert "Opened `diary_model.py`" in md
    assert "```python\nimport psyneulink as pnl\n" in md
    assert md.count("```python") == 1 and "The same code as the save at" in md
    assert "| Trial | A \\| out |" in md and "| 0 | [0.5] |" in md
    assert "```text\nValueError: bad gain\n```" in md and "Error (line 4)" in md
    assert "Note (spoken, Apple speech)" in md and "> First line\n> second line" in md
    assert str(Path.home()) not in md or str(Path.home()) == "/"


def test_export_says_when_a_linked_version_was_deleted(model):
    sid = notebook.start("s")["active"]["id"]
    notebook.add_entry("save", {"file_path": str(model)})
    checkpoints.delete(model, _entries(sid)[0]["checkpoint"])
    assert "no longer kept" in notebook.export_markdown(sid)["markdown"]


def test_a_cut_short_line_is_skipped(model):
    sid = notebook.start("s")["active"]["id"]
    notebook.add_entry("note", {"text": "kept"})
    with open(notebook.sessions_dir() / f"{sid}.jsonl", "a") as f:
        f.write('{"type":"entry","kind":"no')
    assert [e["text"] for e in _entries(sid)] == ["kept"]
    assert notebook.list_sessions()[0]["entries"] == 1


def test_nothing_is_written_beside_the_model(model):
    before = sorted(p.name for p in model.parent.iterdir())
    notebook.start("s")
    for kind, body in (("open", {}), ("save", {}), ("note", {"text": "n"})):
        notebook.add_entry(kind, {"file_path": str(model), **body})
    notebook.stop()
    assert sorted(p.name for p in model.parent.iterdir()) == before


def test_off_on_the_hosted_service(monkeypatch, model):
    from app.services import deployment_mode

    monkeypatch.setattr(deployment_mode, "current_mode", lambda: deployment_mode.HOSTED)
    s = client.get("/api/diary").json()
    assert s["available"] is False and s["active"] is None
    r = client.post("/api/diary/start", json={"title": "s"})
    assert r.status_code == 409 and "hosted" in r.json()["detail"]
    assert client.post("/api/diary/entries", json={"kind": "note", "text": "x"}).status_code == 409


def test_a_note_is_typed_unless_marked_spoken(model):
    sid = notebook.start("s")["active"]["id"]
    notebook.add_entry("note", {"text": "typed one"})
    notebook.add_entry("note", {"text": "said one", "source": "spoken", "engine": "Apple speech"})
    notebook.add_entry("note", {"text": "typed, engine ignored", "engine": "x"})
    notes = _entries(sid)
    assert [n["source"] for n in notes] == ["typed", "spoken", "typed"]
    assert notes[1]["engine"] == "Apple speech" and "engine" not in notes[2]
    assert client.post("/api/diary/entries", json={"kind": "note", "text": "x", "source": "sung"}).status_code == 400
