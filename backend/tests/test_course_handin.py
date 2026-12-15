"""Course mode v1 (#741): a course session and what it records, the AI
assistant off for as long as one is active (tests/test_assistant_course_session.py),
reading the record back and adding notes but never removing anything,
and the hand-in zip: its exact contents, escaping, no scripts, nothing loaded
from the network, home folders as ~, and no more claimed than is true."""

from __future__ import annotations

import io
import json
import re
import zipfile
from html.parser import HTMLParser
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient

from app.main import app
from app.services import checkpoints, course_handin, notebook

client = TestClient(app)
COURSE = {"course": "NEU 502B", "assignment": "Assignment 3: Stroop"}
CODE = "import psyneulink as pnl\nA = pnl.TransferMechanism(name='A')\n"


@pytest.fixture(autouse=True)
def stores(tmp_path, monkeypatch):
    monkeypatch.setenv(notebook.NOTEBOOK_DIR_ENV, str(tmp_path / "notebook"))
    monkeypatch.setenv(checkpoints.CHECKPOINTS_DIR_ENV, str(tmp_path / "checkpoints"))
    monkeypatch.setattr(checkpoints, "run_in_background", False)
    return tmp_path


@pytest.fixture
def home(tmp_path, monkeypatch) -> Path:
    """A home folder of our own, as the paths in a hand-in must not show it."""
    h = tmp_path / "Users" / "sam"
    h.mkdir(parents=True)
    monkeypatch.setenv("HOME", str(h))
    return h


@pytest.fixture
def model(home) -> Path:
    p = home / "models" / "stroop.py"
    p.parent.mkdir()
    p.write_text(CODE)
    return p


def start(**course) -> str:
    r = client.post("/api/diary/start", json={"course": {**COURSE, **course}})
    assert r.status_code == 200, r.text
    return r.json()["active"]["id"]


def send(kind: str, **body) -> dict:
    r = client.post("/api/diary/entries", json={"kind": kind, **body})
    assert r.status_code == 200, r.text
    return r.json()


def stop() -> None:
    assert client.post("/api/diary/stop").status_code == 200


def preview(sid: str) -> dict:
    r = client.get("/api/diary/handin", params={"id": sid})
    assert r.status_code == 200, r.text
    return r.json()


def files(p: dict) -> dict[str, str]:
    return {f["name"]: f["text"] for f in p["files"]}


def export(sid: str) -> zipfile.ZipFile:
    r = client.post("/api/diary/handin", json={"id": sid, "digest": preview(sid)["digest"]})
    assert r.status_code == 200, r.text
    return zipfile.ZipFile(io.BytesIO(r.content))


def entries(sid: str) -> list[dict]:
    return [r for r in notebook.read_session(sid)["records"] if r["type"] == "entry"]


# ── the session ────────────────────────────────────────────────────────


def test_a_course_session_has_its_names_and_records_the_defaults(model):
    sid = start()
    active = client.get("/api/diary").json()["active"]
    assert active["title"] == "NEU 502B: Assignment 3: Stroop"
    assert active["course"] == {**COURSE, "record": ["save", "run", "error", "note"]}
    assert send("save", file_path=str(model))["recorded"]
    assert send("run", summary={"composition": "c"})["recorded"]
    assert send("error", message="boom")["recorded"]
    assert send("note", text="hm")["recorded"]
    # Opens and edits only when the assignment asks, whatever the page sends.
    assert send("open", file_path=str(model)) == {"recorded": False, "reason": "not_chosen"}
    assert send("edit", text="Modified gain in A") == {"recorded": False, "reason": "not_chosen"}
    assert [e["kind"] for e in entries(sid)] == ["save", "run", "error", "note"]
    assert client.get("/api/diary/sessions").json()["sessions"][0]["course"]["assignment"] == COURSE["assignment"]


def test_the_assignment_chooses_what_is_recorded_and_notes_always_are(model):
    sid = start(record=["edit", "run"])
    assert send("edit", text="Modified gain in A")["recorded"]
    assert send("note", text="mine")["recorded"]
    assert not send("save", file_path=str(model))["recorded"]
    assert [e["kind"] for e in entries(sid)] == ["edit", "note"]


def test_a_diary_records_no_edits(model):
    client.post("/api/diary/start", json={"title": "mine"})
    assert send("edit", text="Modified gain in A") == {"recorded": False, "reason": "not_chosen"}
    assert send("open", file_path=str(model))["recorded"]


@pytest.mark.parametrize("course", [
    {"course": " "}, {"assignment": ""}, {"course": "x" * 81}, {"assignment": "x" * 121}, {"record": ["screenshots"]},
])
def test_bad_course_sessions_are_refused(course):
    assert client.post("/api/diary/start", json={"course": {**COURSE, **course}}).status_code == 400
    assert client.get("/api/diary").json()["active"] is None


def test_assistant_turns_cannot_be_chosen_while_the_assistant_is_off():
    r = client.post("/api/diary/start", json={"course": {**COURSE, "record": ["save", "assistant"]}})
    assert r.status_code == 400 and "security review" in r.json()["detail"]


# ── reading it back, and notes ─────────────────────────────────────────


def test_notes_can_be_added_after_the_stop_and_nothing_can_be_removed(model):
    sid = start()
    send("save", file_path=str(model))
    # While it is active, notes go in the ordinary way.
    assert client.post("/api/diary/review-note", json={"id": sid, "text": "x"}).status_code == 409
    stop()
    path = notebook.sessions_dir() / f"{sid}.jsonl"
    before = path.read_text()
    assert client.post("/api/diary/review-note", json={"id": sid, "text": " "}).status_code == 400
    assert client.post("/api/diary/review-note", json={"id": sid, "text": "Entry 2 is the one to read."}).status_code == 200
    assert path.read_text().startswith(before)
    note = entries(sid)[-1]
    assert note["review"] is True and note["text"] == "Entry 2 is the one to read."
    assert "added in review, after recording stopped" in files(preview(sid))["report.html"]
    # No route under /diary changes or removes an entry.
    diary = {p: set(ops) for p, ops in app.openapi()["paths"].items() if p.startswith("/api/diary")}
    assert set().union(*diary.values()) == {"get", "post"}
    assert set(diary) == {"/api/diary" + p for p in (
        "", "/start", "/pause", "/resume", "/stop", "/entries", "/review-note", "/handin", "/sessions", "/session", "/export")}


def test_only_a_course_session_is_handed_in_or_noted_later():
    sid = client.post("/api/diary/start", json={"title": "mine"}).json()["active"]["id"]
    stop()
    assert client.get("/api/diary/handin", params={"id": sid}).status_code == 409
    assert client.post("/api/diary/review-note", json={"id": sid, "text": "x"}).status_code == 409


def test_an_export_needs_a_stopped_session_and_the_record_that_was_reviewed(model):
    sid = start()
    send("note", text="one")
    seen = preview(sid)
    assert seen["ready"] is False
    assert client.post("/api/diary/handin", json={"id": sid, "digest": seen["digest"]}).status_code == 409
    stop()
    seen = preview(sid)
    assert seen["ready"] is True
    client.post("/api/diary/review-note", json={"id": sid, "text": "two"})
    r = client.post("/api/diary/handin", json={"id": sid, "digest": seen["digest"]})
    assert r.status_code == 409 and "changed since you reviewed" in r.json()["detail"]
    assert client.post("/api/diary/handin", json={"id": sid}).status_code == 422


# ── the zip ────────────────────────────────────────────────────────────


def full_session(model: Path) -> str:
    sid = start(record=list(notebook.COURSE_KINDS))
    send("open", file_path=str(model))
    send("save", file_path=str(model))
    model.write_text(CODE + "B = pnl.TransferMechanism(name='B')\n")
    send("save", file_path=str(model))
    model.write_text(CODE)
    send("save", file_path=str(model))
    send("edit", text="Modified gain in A", file_path=str(model))
    send("run", file_path=str(model), summary={
        "composition": "stroop", "num_trials": 40, "execution_mode": "Python", "duration_ms": 1234,
        "outputs": ["B"], "trials": [[[0.5, 0.25]]] * 20, "inputs": {"A": [[1, 0]] * 20}})
    send("error", message="NameError: C", line=3, during="run", file_path=str(model))
    send("note", text="First line\nSecond line", file_path=str(model))
    client.post("/api/diary/pause")
    client.post("/api/diary/resume")
    stop()
    return sid


def test_the_zip_holds_exactly_the_report_and_the_record_that_were_previewed(model):
    sid = full_session(model)
    shown = preview(sid)
    assert re.fullmatch(r"hand-in-neu-502b-assignment-3-stroop-\d{4}-\d\d-\d\d\.zip", shown["filename"])
    with export(sid) as z:
        assert z.namelist() == ["report.html", "record.yaml"]
        assert z.testzip() is None and z.comment == b"" and all(i.comment == b"" for i in z.infolist())
        for f in shown["files"]:
            assert z.read(f["name"]).decode() == f["text"]
            assert len(z.read(f["name"])) == f["bytes"]
    first = client.post("/api/diary/handin", json={"id": sid, "digest": shown["digest"]})
    again = client.post("/api/diary/handin", json={"id": sid, "digest": shown["digest"]})
    assert first.content == again.content
    assert first.headers["content-disposition"] == f'attachment; filename="{shown["filename"]}"'


def test_the_record_holds_these_fields_and_no_others(model, home):
    record = yaml.safe_load(files(preview(full_session(model)))["record.yaml"])
    assert list(record) == ["format", "about", "course", "assignment", "started", "stopped", "recorded",
                            "not_recorded", "ai_assistant", "made_by", "entries"]
    assert record["format"] == "pnv-course-record/1" and record["ai_assistant"] == "off"
    by_kind: dict[str, set] = {}
    for e in record["entries"]:
        by_kind.setdefault(e["kind"], set()).update(e)
    base = {"number", "time", "kind"}
    assert by_kind == {
        "started": base, "paused": base, "resumed": base, "stopped": base,
        "open": base | {"file"},
        "save": base | {"file", "code", "same_code_as_entry"},
        "edit": base | {"file", "text"},
        "run": base | {"file", "composition", "execution_mode", "num_trials", "duration_ms", "inputs", "outputs", "trials"},
        "error": base | {"file", "line", "during", "message"},
        "note": base | {"file", "text"},
    }
    saves = [e for e in record["entries"] if e["kind"] == "save"]
    assert saves[0]["code"] == CODE and saves[1]["code"].startswith(CODE)
    assert saves[2]["same_code_as_entry"] == saves[0]["number"]
    assert saves[0]["file"] == "~/models/stroop.py"
    assert [e["number"] for e in record["entries"]] == list(range(1, len(record["entries"]) + 1))


def test_a_field_added_to_the_diary_later_stays_out_of_the_zip(model):
    sid = start()
    notebook._append(sid, {"type": "entry", "kind": "note", "at": 1.0, "text": "hi", "new_private_field": "private"})
    stop()
    assert "private" not in json.dumps(preview(sid))


def test_home_folders_are_written_as_a_tilde_everywhere(model, home):
    (model).write_text(f"DATA = '{home}/data/x.csv'\nOTHER = '/Users/another.person/y'\nW = 'C:\\\\Users\\\\pat\\\\z'\n")
    sid = start(record=list(notebook.COURSE_KINDS))
    send("open", file_path=str(model))
    send("save", file_path=str(model))
    send("error", message=f'File "{model}", line 1\nFile "{Path(home).resolve()}/lib.py"')
    send("note", text=f"see {home}. Also {home}antha/keep")
    send("edit", text=f"Opened {home}/a")
    send("run", summary={"composition": "c", "inputs": {f"{home}/n": [[1]]}, "outputs": [f"{home}/o"], "trials": [[[1]]]})
    stop()
    for name, text in files(preview(sid)).items():
        for private in (f"{home}/", f"{home}.", "another.person", "pat\\", "Users"):
            # The neighbor's name is a different folder, so it stays readable.
            assert private not in text.replace(f"{home}antha", ""), (name, private)
        assert "~/data/x.csv" in text and "~/models/stroop.py" in text
    # Web addresses are not home folders.
    assert course_handin.tilde("https://example.org/home/page /Users/Shared/x") == "https://example.org/home/page /Users/Shared/x"


class _Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags: list[tuple[str, dict]] = []
        self.text = ""

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def handle_data(self, data):
        self.text += data


ALLOWED_TAGS = {
    "html", "head", "meta", "title", "style", "body", "header", "main", "section", "h1", "h2", "h3", "p", "ol", "li",
    "table", "caption", "thead", "tbody", "tr", "th", "td", "time", "pre", "ins", "del", "code", "blockquote",
}


def test_all_text_is_escaped_and_the_report_has_no_script_and_loads_nothing(home):
    evil = "</pre></style></title><script>alert(1)</script><img src=x onerror=alert(2)><a href='https://evil.example'>x</a>\"'&"
    folder = home / "<b>models<b>"
    folder.mkdir()
    bad = folder / "<img src=x onerror=alert(3)>.py"
    sid = start(course="<script>c</script>", assignment="\"><svg onload=alert(4)>", record=list(notebook.COURSE_KINDS))
    bad.write_text(f"# {evil}\n")
    send("open", file_path=str(bad))
    send("save", file_path=str(bad))
    bad.write_text(f"# {evil}\n# {evil} again\n")
    send("save", file_path=str(bad))
    send("edit", text=evil)
    send("error", message=evil)
    send("run", file_path=str(bad), summary={"composition": evil, "execution_mode": evil, "outputs": [evil], "trials": [[[evil]]], "inputs": {evil: [[evil]]}})
    send("note", text=evil, source="spoken", engine=evil)
    send("note", text="hidden \u202e order \x07")
    stop()
    html = files(preview(sid))["report.html"]
    page = _Tags()
    page.feed(html)
    assert {t for t, _ in page.tags} <= ALLOWED_TAGS
    attrs = {a for _, d in page.tags for a in d}
    assert attrs <= {"lang", "charset", "http-equiv", "content", "name", "class", "id", "aria-labelledby", "scope", "datetime"}
    policy = next(d["content"] for t, d in page.tags if d.get("http-equiv") == "Content-Security-Policy")
    assert policy.startswith("default-src 'none'") and "script" not in policy
    css = html.split("<style>")[1].split("</style>")[0]
    assert "url(" not in css and "@import" not in css
    # Escaped, and all still there to read.
    assert evil in page.text and "[U+202E]" in page.text and "[U+0007]" in page.text
    # And the YAML reads back as plain text, not as tags.
    record = yaml.safe_load(files(preview(sid))["record.yaml"])
    assert [e["text"] for e in record["entries"] if e["kind"] == "note"][0] == evil


def test_the_report_reads_in_order_for_a_screen_reader_and_without_color(model):
    html = files(preview(full_session(model)))["report.html"]
    page = _Tags()
    page.feed(html)
    tags = [t for t, _ in page.tags]
    assert page.tags[0] == ("html", {"lang": "en"})
    assert tags.count("h1") == 1 and tags.count("main") == 1
    levels = [int(t[1]) for t in tags if re.fullmatch(r"h[1-6]", t)]
    assert all(b - a <= 1 for a, b in zip(levels, levels[1:]))
    assert all(d.get("scope") in ("col", "row") for t, d in page.tags if t == "th")
    # Every kind is named in words, and changed lines carry + and -.
    for words in ("Opened stroop.py", "Saved stroop.py", "Ran stroop in stroop.py", "Error while running, line 3", "Student's note",
                  "Edit", "Recording paused", "+B = pnl.TransferMechanism", "-B = pnl.TransferMechanism",
                  "Results (the first 20 of 40 trials)", "The code as last saved"):
        assert words in page.text, words
    # Black on white; grays only as dark as text needs (4.5:1), for borders.
    assert set(re.findall(r"#[0-9a-f]{3,6}\b", html.split("</style>")[0])) == {"#fff", "#000", "#767676"}
    assert "@media print" in html


def test_the_report_does_not_claim_to_be_proof(model):
    for text in files(preview(full_session(model))).values():
        words = " ".join(text.split())
        assert "not proof" in words and "can be edited" in words
        assert not re.search(r"tamper|verified|certif|guarantee|authentic|secure", words, re.IGNORECASE)


def test_code_deleted_since_is_said_not_hidden_and_a_moved_model_keeps_its_code(model, home):
    sid = start()
    send("save", file_path=str(model))
    stop()
    moved = home / "models" / "renamed.py"
    model.rename(moved)
    assert checkpoints.follow_move(model, moved)
    assert CODE in yaml.safe_load(files(preview(sid))["record.yaml"])["entries"][1]["code"]
    checkpoints.delete_all(moved)
    for text in files(preview(sid)).values():
        assert "deleted on the student's computer" in re.sub(r"\s+", " ", text).replace("&#x27;", "'").replace("''", "'")


def test_the_mac_apps_save_panel_path(model, tmp_path):
    sid = full_session(model)
    digest = preview(sid)["digest"]
    out = tmp_path / "out"
    out.mkdir()
    for wrong in ("relative.zip", str(out / "model.py"), str(tmp_path / "nowhere" / "a.zip"), str(out)):
        assert client.post("/api/diary/handin", json={"id": sid, "digest": digest, "destination": wrong}).status_code == 400
    target = out / "mine.zip"
    r = client.post("/api/diary/handin", json={"id": sid, "digest": digest, "destination": str(target)})
    assert r.status_code == 200 and r.json()["saved"] == str(target)
    assert [p.name for p in out.iterdir()] == ["mine.zip"]
    assert zipfile.ZipFile(target).namelist() == ["report.html", "record.yaml"]


def test_hosted_has_no_course_sessions(monkeypatch):
    monkeypatch.setenv("PSYNEUVIEW_DEPLOYMENT_MODE", "hosted")
    assert client.post("/api/diary/start", json={"course": COURSE}).status_code == 409
    assert notebook.assistant_block() is None
