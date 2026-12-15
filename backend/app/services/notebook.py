"""The diary: a record of how a model was built, kept while the user records (#616).

**Off until the user starts a session** (File ▸ Start diary session…):
starting one is the consent, and a red Recording pill shows for as long as
it lasts. Pause records nothing until Resume; Stop ends the session.

What a session records (owner decision 1a, 2026-12-11): opening a model,
saving it (with its code), running it (the settings and a capped summary of
the results), errors, and the user's own notes. Never every keystroke, never
the assistant, never screenshots. The page sends each entry as it happens,
from the activity log's call sites (``frontend/src/utils/diaryRecorder.ts``);
this module keeps them.

**Where.** One append-only file per session, one JSON object to a line, in
PsyNeuView's own folder, never in the project folder (owner decision 2a)::

    ~/.psyneuview/notebook/
        active.json                 the session being recorded, if any
        sessions/<id>.jsonl         line 1 the session, then one entry a line

A save's code is not copied here: the save entry links to a version in the
Versions store (``app.services.checkpoints``, #722), taken with the reason
``diary`` and kept while versions are pruned, so the same code is stored
once whichever of the two kept it.

**Export** is Markdown (owner decision 3a): code in fenced blocks, run
summaries as tables.

**A course session** (#741) is a diary session with a course and an assignment
name, and the assignment's choice of what is recorded (``COURSE_DEFAULT``;
``COURSE_OPTIONAL`` only when the assignment asks). The choice is kept here,
not only in the page: anything else the page sends is dropped. While one is
active, recording or paused, the AI assistant is off
(:func:`assistant_block`). Once stopped, the student reads the whole record,
may add notes to it (:func:`add_review_note`; there is no way to change or
remove an entry) and exports the hand-in zip (``app.services.course_handin``).

Off on the shared hosted PsyNeuView, as Versions are: one server for
several people.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Optional

from app.services.app_config import CONFIG_ENV, app_config_path
from app.services.home_paths import tilde

#: Overrides where the notebook lives (tests and the e2e harness).
NOTEBOOK_DIR_ENV = "PSYNEUVIEW_NOTEBOOK_DIR"

SCHEMA = "pnv-diary/1"
ACTIVE_NAME = "active.json"

#: What the page may record. Session events (start, pause, resume, stop) are
#: written by this module itself.
ENTRY_KINDS = ("open", "save", "run", "error", "note")
#: A course session (#741): recorded unless the assignment says otherwise, and
#: recorded only when it asks. A diary never records edits.
COURSE_DEFAULT = ("save", "run", "error", "note")
COURSE_OPTIONAL = ("open", "edit")
COURSE_KINDS = COURSE_DEFAULT + COURSE_OPTIONAL
EVENT_KINDS = ("start", "pause", "resume", "stop")

MAX_TITLE = 120
MAX_THEME = 80
MAX_NOTE = 10_000
MAX_COURSE = 80
MAX_ASSIGNMENT = 120
MAX_EDIT = 300
MAX_ERROR = 1_000
#: A run summary is capped twice: the page sends a short one, and this keeps
#: whatever arrives under this many bytes (large models make megabytes).
MAX_RUN_BYTES = 16_000
MAX_TRIALS = 20
MAX_OUTPUTS = 12
MAX_VALUES = 8

HOSTED_NOTE = "The diary isn't available on the shared hosted PsyNeuView."

ASSISTANT_OFF_NOTE = (
    "The AI assistant is off during a course session, also while it is paused, until its outside security review is done."
)
#: The marker file exists but can't be read: whether a course session is
#: active is unknown, so the assistant stays off (the safe side).
ASSISTANT_UNKNOWN_NOTE = (
    "The AI assistant is off because PsyNeuView can't tell whether a course session is being recorded: "
    "its note of the current session can't be read. Starting a new diary session, then stopping it, puts this right."
)

_lock = threading.RLock()


def _now() -> float:
    return time.time()


# ── Where it lives ─────────────────────────────────────────────────────


def root_dir() -> Path:
    """``~/.psyneuview/notebook``, or beside a redirected preferences file (the
    e2e harness and tests), or the override."""
    env = os.environ.get(NOTEBOOK_DIR_ENV, "").strip()
    if env:
        return Path(env).expanduser()
    if os.environ.get(CONFIG_ENV, "").strip():
        return app_config_path().parent / "notebook"
    return Path.home() / ".psyneuview" / "notebook"


def sessions_dir() -> Path:
    return root_dir() / "sessions"


def available() -> bool:
    """False on the shared hosted PsyNeuView, as for Versions."""
    from app.services import checkpoints

    return checkpoints.available()


class DiaryError(Exception):
    """A request the diary refuses; ``status`` is the HTTP code to answer."""

    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


def _session_path(session_id: str) -> Path:
    if not re.fullmatch(r"[0-9]{8}-[0-9]{6}-[0-9a-f]{6}", session_id or ""):
        raise DiaryError("No such diary session.", 404)
    return sessions_dir() / f"{session_id}.jsonl"


# ── The active session ─────────────────────────────────────────────────


def _read_active() -> Optional[dict]:
    try:
        data = json.loads((root_dir() / ACTIVE_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("id"), str):
        return None
    try:
        if not _session_path(data["id"]).exists():
            return None
    except DiaryError:
        return None
    return data


def _write_active(active: Optional[dict]) -> None:
    target = root_dir() / ACTIVE_NAME
    if active is None:
        try:
            target.unlink()
        except FileNotFoundError:
            pass
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".{target.name}.{secrets.token_hex(6)}.tmp"
    tmp.write_text(json.dumps(active), encoding="utf-8")
    os.replace(tmp, target)


def _append(session_id: str, record: dict) -> None:
    """One line, appended. A line is written whole or (after a crash) cut
    short; a reader skips a line that isn't JSON."""
    path = _session_path(session_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"
    with open(path, "a", encoding="utf-8") as f:
        f.write(line)


def assistant_block() -> Optional[str]:
    """Why the AI assistant must stay off now, or ``None`` (#741): a course
    session is active, recording or paused. Read from disk on every call, so
    it holds across a restart and for every PsyNeuView on this computer."""
    if not available():
        return None
    try:
        data = json.loads((root_dir() / ACTIVE_NAME).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return ASSISTANT_UNKNOWN_NOTE
    if not isinstance(data, dict):
        return ASSISTANT_UNKNOWN_NOTE
    active = _read_active()
    return ASSISTANT_OFF_NOTE if active and active.get("course") else None


def status() -> dict:
    """Whether the diary can be used here, where it is kept, and the session
    being recorded (``null`` when none)."""
    with _lock:
        active = _read_active() if available() else None
        out: dict[str, Any] = {"available": available(), "folder": str(root_dir()), "active": None}
        if active:
            out["active"] = {
                "id": active["id"],
                "title": active.get("title", ""),
                "theme": active.get("theme"),
                "started_at": active.get("started_at"),
                "paused": bool(active.get("paused")),
                "entries": int(active.get("entries", 0)),
                # Course, assignment and what is recorded (#741); null for a diary.
                "course": active.get("course"),
            }
        return out


def _require_available() -> None:
    if not available():
        raise DiaryError(HOSTED_NOTE)


def _require_active() -> dict:
    active = _read_active()
    if not active:
        raise DiaryError("No diary session is being recorded.")
    return active


def _course_header(course: Any) -> dict:
    """The course, the assignment and what is recorded, checked (#741)."""
    c = course if isinstance(course, dict) else {}
    out: dict[str, Any] = {}
    for key, label, limit in (("course", "course name", MAX_COURSE), ("assignment", "assignment name", MAX_ASSIGNMENT)):
        text = " ".join(str(c.get(key) or "").split())
        if not text:
            raise DiaryError(f"A course session needs the {label}.", 400)
        if len(text) > limit:
            raise DiaryError(f"The {label} can be at most {limit} characters.", 400)
        out[key] = text
    record = c.get("record")
    record = list(COURSE_DEFAULT) if record is None else record
    if not isinstance(record, list):
        raise DiaryError("What is recorded must be a list.", 400)
    if "assistant" in record:
        raise DiaryError(f"Assistant turns can't be recorded: {ASSISTANT_OFF_NOTE[0].lower()}{ASSISTANT_OFF_NOTE[1:]}", 400)
    unknown = [k for k in record if k not in COURSE_KINDS]
    if unknown:
        raise DiaryError(f"Unknown diary entry: {unknown[0]}", 400)
    # The student's own notes are always theirs to add.
    out["record"] = [k for k in COURSE_KINDS if k in record or k == "note"]
    return out


def start(title: str, theme: Optional[str] = None, course: Optional[dict] = None) -> dict:
    """Start a diary session, or with ``course`` (its course, assignment and
    what to record) a course session, whose title is made from the two names."""
    _require_available()
    course_header = _course_header(course) if course is not None else None
    if course_header:
        title, theme = f"{course_header['course']}: {course_header['assignment']}", None
    title = (title or "").strip()
    theme = (theme or "").strip() or None
    if not title:
        raise DiaryError("A diary session needs a title.", 400)
    if not course_header and len(title) > MAX_TITLE:
        raise DiaryError(f"A title can be at most {MAX_TITLE} characters.", 400)
    if theme and len(theme) > MAX_THEME:
        raise DiaryError(f"A theme can be at most {MAX_THEME} characters.", 400)
    with _lock:
        if _read_active():
            raise DiaryError("A diary session is already being recorded. Stop it first.")
        at = _now()
        session_id = time.strftime("%Y%m%d-%H%M%S", time.localtime(at)) + "-" + secrets.token_hex(3)
        _append(session_id, {
            "type": "session", "schema": SCHEMA, "id": session_id,
            "title": title, "theme": theme, "started_at": at,
            **({"course": course_header} if course_header else {}),
        })
        _append(session_id, {"type": "event", "kind": "start", "at": at})
        _write_active({
            "id": session_id, "title": title, "theme": theme, "started_at": at, "paused": False, "entries": 0,
            **({"course": course_header} if course_header else {}),
        })
    if course_header:
        # A turn already under way ends now. Every later one is refused where
        # it starts, at each step and at each tool call (assistant_block).
        from app.services.assistant import session as assistant_sessions

        assistant_sessions.stop_all()
    return status()


def _set_paused(paused: bool) -> dict:
    _require_available()
    with _lock:
        active = _require_active()
        if bool(active.get("paused")) != paused:
            active["paused"] = paused
            _append(active["id"], {"type": "event", "kind": "pause" if paused else "resume", "at": _now()})
            _write_active(active)
    return status()


def pause() -> dict:
    return _set_paused(True)


def resume() -> dict:
    return _set_paused(False)


def stop() -> dict:
    """End the session; returns its id, for an export straight after."""
    _require_available()
    with _lock:
        active = _require_active()
        _append(active["id"], {"type": "event", "kind": "stop", "at": _now()})
        _write_active(None)
    return {**status(), "stopped": active["id"]}


# ── Entries ────────────────────────────────────────────────────────────


def _clip(text: Any, limit: int) -> str:
    """At most ``limit`` characters, home folders as ``~`` first: cut in two,
    one could no longer be recognized, and would show a name (#741)."""
    s = tilde(str(text or "")[: limit + 4_000])
    return s if len(s) <= limit else s[: limit - 1] + "…"


def _cap_number(v: Any) -> Any:
    if isinstance(v, float):
        return float(f"{v:.6g}")
    return v


def _cap_values(values: Any) -> Any:
    """A value as a short list: at most MAX_VALUES numbers a vector."""
    if isinstance(values, list):
        out = [_cap_values(v) for v in values[:MAX_VALUES]]
        if len(values) > MAX_VALUES:
            out.append("…")
        return out
    if isinstance(values, (int, float)):
        return _cap_number(values)
    return _clip(values, 40) if values is not None else None


def cap_run_summary(summary: Any) -> dict:
    """The run summary the page sent, made small: the settings, the output
    names, and at most MAX_TRIALS trials of at most MAX_OUTPUTS outputs."""
    s = summary if isinstance(summary, dict) else {}
    outputs = [_clip(n, 80) for n in (s.get("outputs") or [])[:MAX_OUTPUTS]] if isinstance(s.get("outputs"), list) else []
    trials_in = s.get("trials") if isinstance(s.get("trials"), list) else []
    trials = []
    for t in trials_in[:MAX_TRIALS]:
        if isinstance(t, list):
            trials.append([_cap_values(v) for v in t[:MAX_OUTPUTS]])
    out: dict[str, Any] = {
        "composition": _clip(s.get("composition"), 120),
        "execution_mode": _clip(s.get("execution_mode"), 40) or None,
        "num_trials": s.get("num_trials") if isinstance(s.get("num_trials"), int) else len(trials_in),
        "duration_ms": s.get("duration_ms") if isinstance(s.get("duration_ms"), (int, float)) else None,
        "outputs": outputs,
        "trials": trials,
        "trials_shown": len(trials),
    }
    inputs = s.get("inputs")
    if isinstance(inputs, dict):
        out["inputs"] = {
            _clip(k, 80): _cap_values(v if isinstance(v, list) else [v])
            for k, v in list(inputs.items())[:MAX_OUTPUTS]
        }
    # Whatever got through, never more than MAX_RUN_BYTES: fewer trials first.
    while len(json.dumps(out)) > MAX_RUN_BYTES and out["trials"]:
        out["trials"] = out["trials"][: len(out["trials"]) // 2]
        out["trials_shown"] = len(out["trials"])
    if len(json.dumps(out)) > MAX_RUN_BYTES:
        out.pop("inputs", None)
    return out


def _link_save(file_path: str) -> dict:
    """A save's code, as a version in the Versions store (taken with the
    reason ``diary``, so pruning keeps it). Read from the file just saved."""
    from app.services import checkpoints

    out: dict[str, Any] = {"file_path": file_path}
    try:
        source = Path(file_path).read_text(encoding="utf-8")
    except OSError as e:
        out["code_missing"] = f"couldn't read the file: {e.strerror or e}"
        return out
    try:
        made = checkpoints.create(file_path, source, reason="diary")
    except (OSError, ValueError) as e:
        out["code_missing"] = f"couldn't keep the code: {e}"
        return out
    if made is None:
        out["code_missing"] = "a protected PsyNeuLink file: its code isn't kept"
        return out
    out["checkpoint"] = made.entry["id"]
    out["hash"] = made.entry["hash"]
    out["lines"] = source.count("\n") + (0 if source.endswith("\n") or not source else 1)
    return out


def _note_fields(payload: dict) -> dict:
    """A note's text and its origin, checked."""
    text = str(payload.get("text") or "").strip()
    if not text:
        raise DiaryError("A note can't be empty.", 400)
    if len(text) > MAX_NOTE:
        raise DiaryError(f"A note can be at most {MAX_NOTE:,} characters.", 400)
    # #617: typed (the default) or spoken, and for a spoken note which
    # speech engine (owner decision 3a: the text, marked "spoken").
    source = payload.get("source") or ("spoken" if payload.get("spoken") else "typed")
    if source not in ("typed", "spoken"):
        raise DiaryError("A note's source is typed or spoken.", 400)
    out: dict[str, Any] = {"text": text, "source": source}
    if source == "spoken" and payload.get("engine"):
        out["engine"] = _clip(payload.get("engine"), 60)
    return out


def add_review_note(session_id: str, payload: dict) -> dict:
    """A note the student adds to a stopped course session while reading the
    record before handing it in (#741). Appended, like everything else, and
    marked as added then. There is no counterpart that removes anything."""
    _require_available()
    fields = _note_fields(payload)
    with _lock:
        session = read_session(session_id)
        if not session.get("course"):
            raise DiaryError("Only a course session takes notes after it has stopped.")
        if session["recording"]:
            raise DiaryError("This session is still active; add the note to the diary itself.")
        entry = {"type": "entry", "kind": "note", "at": _now(), **fields, "review": True}
        _append(session_id, entry)
    return {"recorded": True, "entry": entry}


def _records(active: dict, kind: str) -> bool:
    """Whether the active session records this kind: a course session what
    its assignment chose (#741), a diary everything but edits."""
    course = active.get("course")
    return kind in (course.get("record") or ()) if course else kind in ENTRY_KINDS


def add_entry(kind: str, payload: dict) -> dict:
    """Record one entry in the session being recorded. Nothing is recorded
    while paused (``{"recorded": False, "reason": "paused"}``) or with no
    session (``"reason": "off"``): the page may send without asking first."""
    if kind not in ENTRY_KINDS and kind not in COURSE_KINDS:
        raise DiaryError(f"Unknown diary entry: {kind}", 400)
    _require_available()
    with _lock:
        active = _read_active()
        if not active:
            return {"recorded": False, "reason": "off"}
        if active.get("paused"):
            return {"recorded": False, "reason": "paused"}
        if not _records(active, kind):
            return {"recorded": False, "reason": "not_chosen"}
        session_id = active["id"]
    entry: dict[str, Any] = {"type": "entry", "kind": kind, "at": _now()}
    file_path = payload.get("file_path")
    if file_path is not None and not isinstance(file_path, str):
        raise DiaryError("file_path must be text.", 400)
    if file_path:
        # The page's activity log writes the home folder as "~".
        file_path = os.path.expanduser(file_path)
    if kind == "open":
        if not file_path:
            raise DiaryError("An open needs the file's path.", 400)
        entry["file_path"] = file_path
    elif kind == "save":
        if not file_path:
            raise DiaryError("A save needs the file's path.", 400)
        # Outside the lock: keeping the code may take a moment.
        entry.update(_link_save(file_path))
    elif kind == "run":
        entry["file_path"] = file_path
        entry["outcome"] = "ok"
        entry["summary"] = cap_run_summary(payload.get("summary"))
    elif kind == "error":
        message = _clip(payload.get("message"), MAX_ERROR).strip()
        if not message:
            raise DiaryError("An error entry needs its message.", 400)
        entry["file_path"] = file_path
        entry["message"] = message
        if isinstance(payload.get("line"), int):
            entry["line"] = payload["line"]
        if payload.get("during") in ("open", "run", "learn", "save", "edit"):
            entry["during"] = payload["during"]
    elif kind == "note":
        entry.update(_note_fields(payload))
        entry["file_path"] = file_path
    elif kind == "edit":
        # What changed, in the words of History ("Modified gain in hidden");
        # never the code typed.
        text = _clip(payload.get("text"), MAX_EDIT).strip()
        if not text:
            raise DiaryError("An edit needs its description.", 400)
        entry["text"] = text
        entry["file_path"] = file_path
    entry = {k: v for k, v in entry.items() if v is not None}
    with _lock:
        active = _read_active()
        # Stopped, paused or another session started while the code was being
        # kept: not recorded.
        if not active or active.get("paused") or active["id"] != session_id:
            return {"recorded": False, "reason": "paused" if active and active["id"] == session_id else "off"}
        _append(active["id"], entry)
        active["entries"] = int(active.get("entries", 0)) + 1
        _write_active(active)
    return {"recorded": True, "entry": entry}


# ── Reading sessions back ──────────────────────────────────────────────


def read_session(session_id: str) -> dict:
    """The session's header and its records, oldest first. A line that
    isn't JSON (cut short by a crash) is skipped."""
    path = _session_path(session_id)
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        raise DiaryError("No such diary session.", 404)
    header: Optional[dict] = None
    records: list[dict] = []
    for line in lines:
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if not isinstance(rec, dict):
            continue
        if rec.get("type") == "session" and header is None:
            header = rec
        elif rec.get("type") in ("entry", "event"):
            records.append(rec)
    if header is None:
        raise DiaryError("That diary session's file is damaged.", 500)
    active = _read_active()
    return {
        **header,
        "recording": bool(active and active["id"] == session_id),
        "paused": bool(active and active["id"] == session_id and active.get("paused")),
        "records": records,
    }


def list_sessions() -> list[dict]:
    """Every session, newest first: id, title, theme, when, how many entries."""
    out = []
    try:
        files = sorted(sessions_dir().glob("*.jsonl"), reverse=True)
    except OSError:
        return out
    for f in files:
        try:
            s = read_session(f.stem)
        except DiaryError:
            continue
        out.append({
            "id": s["id"], "title": s.get("title"), "theme": s.get("theme"),
            "started_at": s.get("started_at"), "recording": s["recording"], "course": s.get("course"),
            "entries": sum(1 for r in s["records"] if r.get("type") == "entry"),
        })
    return out


# ── Markdown ───────────────────────────────────────────────────────────


def _home(text: str) -> str:
    home = str(Path.home())
    return text.replace(home, "~") if home and home != "/" else text


def _when(at: float) -> str:
    return time.strftime("%H:%M:%S", time.localtime(at))


def _md_cell(v: Any) -> str:
    if isinstance(v, list):
        s = ", ".join(_md_cell(x) for x in v)
        return f"[{s}]"
    return str(v).replace("|", "\\|").replace("\n", " ")


def _fence(code: str) -> str:
    """A fence longer than any run of backticks in the code."""
    longest = max((len(m) for m in re.findall(r"`+", code)), default=0)
    ticks = "`" * max(3, longest + 1)
    body = code if code.endswith("\n") else code + "\n"
    return f"{ticks}python\n{body}{ticks}"


def _run_md(summary: dict) -> list[str]:
    out: list[str] = []
    bits = [f"`{summary.get('composition') or '?'}`"]
    if summary.get("num_trials") is not None:
        n = summary["num_trials"]
        bits.append(f"{n} trial{'s' if n != 1 else ''}")
    if summary.get("execution_mode"):
        bits.append(f"mode {summary['execution_mode']}")
    if summary.get("duration_ms") is not None:
        bits.append(f"{summary['duration_ms'] / 1000:.2f} s")
    out.append(", ".join(bits) + ".")
    outputs = summary.get("outputs") or []
    trials = summary.get("trials") or []
    if trials:
        width = max(len(t) for t in trials)
        names = [outputs[i] if i < len(outputs) else f"output {i}" for i in range(width)]
        out.append("")
        out.append("| Trial | " + " | ".join(_md_cell(n) for n in names) + " |")
        out.append("|---|" + "---|" * width)
        for i, t in enumerate(trials):
            cells = [_md_cell(t[j]) if j < len(t) else "" for j in range(width)]
            out.append(f"| {i} | " + " | ".join(cells) + " |")
        total = summary.get("num_trials") or len(trials)
        if total > len(trials):
            out.append("")
            out.append(f"*The first {len(trials)} of {total} trials.*")
    return out


def saved_code(rec: dict) -> Optional[str]:
    """The code a save entry links to, or ``None`` when it is gone (deleted in
    File ▸ Versions…). Found by its content's hash when the model has moved
    since, and its versions with it."""
    from app.services import checkpoints

    if not rec.get("checkpoint"):
        return None
    try:
        return checkpoints.get(rec.get("file_path"), rec["checkpoint"])["source"]
    except (KeyError, OSError, ValueError, TypeError):
        return checkpoints.source_by_hash(str(rec.get("hash") or ""))


def export_markdown(session_id: str) -> dict:
    """The session as Markdown: ``{"filename", "markdown"}``."""
    s = read_session(session_id)
    lines: list[str] = [f"# {s.get('title') or 'Diary'}", ""]
    started = s.get("started_at")
    meta = []
    if started:
        meta.append("Started " + time.strftime("%Y-%m-%d %H:%M", time.localtime(started)))
    if s.get("theme"):
        meta.append(f"theme: {s['theme']}")
    if s.get("recording"):
        meta.append("still recording")
    if meta:
        lines += ["*" + " · ".join(meta) + "*", ""]
    lines += ["A diary recorded in PsyNeuView: models opened and saved, runs, errors and notes.", ""]
    shown_hash: dict[str, str] = {}
    for rec in s["records"]:
        at = _when(rec.get("at", 0))
        kind = rec.get("kind")
        path = _home(str(rec.get("file_path") or ""))
        name = Path(path).name if path else ""
        if rec.get("type") == "event":
            words = {"start": "Started recording", "pause": "Paused", "resume": "Resumed", "stop": "Stopped recording"}
            lines += [f"*{at} · {words.get(kind, kind)}*", ""]
            continue
        if kind == "open":
            lines += [f"## {at} · Opened `{name}`", "", f"`{path}`", ""]
        elif kind == "save":
            lines += [f"## {at} · Saved `{name}`", ""]
            code: Optional[str] = None
            h = rec.get("hash")
            if rec.get("checkpoint"):
                if h and h in shown_hash:
                    lines += [f"The same code as the save at {shown_hash[h]}.", ""]
                    continue
                code = saved_code(rec)
            if code is not None:
                if h:
                    shown_hash[h] = at
                lines += [_fence(code), ""]
            elif rec.get("code_missing"):
                lines += [f"*The code wasn't kept: {rec['code_missing']}.*", ""]
            else:
                lines += ["*This version of the code is no longer kept (it was deleted in File ▸ Versions…).*", ""]
        elif kind == "run":
            lines += [f"## {at} · Ran `{name}`" if name else f"## {at} · Ran the model", ""]
            lines += _run_md(rec.get("summary") or {}) + [""]
        elif kind == "edit":
            lines += [f"*{at} · Edit: {rec.get('text', '')}*", ""]
        elif kind == "error":
            where = f" (line {rec['line']})" if rec.get("line") else ""
            lines += [f"## {at} · Error{where}", ""]
            lines += ["```text", rec.get("message", ""), "```", ""]
        elif kind == "note":
            said = rec.get("source") == "spoken" or rec.get("spoken")
            spoken = " (spoken" + (f", {rec['engine']}" if rec.get("engine") else "") + ")" if said else ""
            lines += [f"## {at} · Note{spoken}", ""]
            lines += ["> " + line if line else ">" for line in rec.get("text", "").splitlines()]
            lines.append("")
    slug = re.sub(r"[^A-Za-z0-9]+", "-", s.get("title") or "diary").strip("-").lower()[:50] or "diary"
    day = time.strftime("%Y-%m-%d", time.localtime(started or _now()))
    return {"filename": f"diary-{day}-{slug}.md", "markdown": "\n".join(lines).rstrip() + "\n"}
