"""The hand-in of a course session (#741): one zip with two files.

- ``report.html``: the record as a page to read or print (to PDF);
- ``record.yaml``: the same record as data, with every saved version of the
  code in full.

Nothing else goes in: no screenshots, no other files, not the student's name.
Nothing is sent anywhere; the student hands in the file themselves.

**What was reviewed is what is exported.** Both files are made from the record
alone, with no clock in them, so :func:`preview` (what the student reads) and
:func:`export` give the same bytes. An export names the digest of the preview
it follows and is refused when the record has changed since.

**Privacy.** :func:`build_record` picks each field by name, so a field added to
the diary later stays out until someone adds it here. Home folders, from this
computer or any other, are written as ``~`` in every string (``home_paths``).

**The code is never changed without saying so.** A home folder in saved code is
someone's name, so it is written as ``~`` there too, and that save says on
which lines. The student is told in the review; their own file isn't touched.

**The report is safe to open.** All text from the record is escaped, there is
no script, no link and no address to load from, and its own content policy
forbids all three. Characters that would hide or reorder text are written out.

**What it proves.** The record is kept on the student's own computer and can be
edited there. The report says so, and nothing here claims otherwise.
"""

from __future__ import annotations

import difflib
import hashlib
import io
import os
import re
import time
import zipfile
from html import escape
from pathlib import Path
from typing import Any, Optional

import yaml

from app import __version__
from app.services import notebook
from app.services.home_paths import lines_with_homes, tilde

FORMAT = "pnv-course-record/1"
REPORT_NAME = "report.html"
RECORD_NAME = "record.yaml"

#: What each kind of entry is called where the record says what it holds.
KIND_WORDS = {
    "open": "models opened (their names and folders)",
    "save": "saves, with the code",
    "run": "runs, with their settings, inputs and the start of their results",
    "error": "errors",
    "note": "notes",
    "edit": "edits (what was changed, in a few words)",
}

ABOUT = (
    "This record was made by PsyNeuView on the student's own computer while a course session was recording. "
    "The student was shown all of it before handing it in, and could add notes but not remove entries.",
    "It is a record to read alongside the model, not proof. It was kept in ordinary files on the student's computer, "
    "which can be edited, and it can't show work done while paused, outside PsyNeuView or in another session.",
    "PsyNeuView's AI assistant was off for the whole session, pauses included. The record can't show help from anywhere else.",
    "A home folder in a path is written as ~, because it holds a person's name. Where that changes a line of code, "
    "the save says which; the student's own file has the full path. Finished training in the Learn tab isn't recorded, only its errors.",
)


# ── The record ─────────────────────────────────────────────────────────


def _iso(at: float) -> str:
    t = time.localtime(at)
    zone = time.strftime("%z", t)
    return time.strftime("%Y-%m-%dT%H:%M:%S", t) + (f"{zone[:3]}:{zone[3:]}" if zone else "")


def _entry(rec: dict, number: int, shown: dict[str, int]) -> dict:
    """One numbered entry, its fields picked by name."""
    kind = str(rec.get("kind"))
    out: dict[str, Any] = {"number": number, "time": _iso(rec.get("at") or 0)}
    if rec.get("type") == "event":
        return {**out, "kind": {"start": "started", "pause": "paused", "resume": "resumed", "stop": "stopped"}.get(kind, kind)}
    out["kind"] = kind
    if rec.get("file_path"):
        out["file"] = str(rec["file_path"])
    if kind == "save":
        digest = str(rec.get("hash") or "")
        if digest and digest in shown:
            out["same_code_as_entry"] = shown[digest]
            return out
        code = notebook.saved_code(rec)
        if code is None:
            out["code_missing"] = str(rec.get("code_missing") or "this version was deleted on the student's computer, in File ▸ Versions…")
            return out
        if digest:
            shown[digest] = number
        hidden = lines_with_homes(code)
        if hidden:
            out["home_folder_written_as_tilde_on_lines"] = hidden
        out["code"] = code
    elif kind == "run":
        s = rec.get("summary") or {}
        for key in ("composition", "execution_mode", "num_trials", "duration_ms", "inputs", "outputs", "trials"):
            if s.get(key) not in (None, "", [], {}):
                out[key] = s[key]
    elif kind == "error":
        if rec.get("line"):
            out["line"] = rec["line"]
        if rec.get("during"):
            out["during"] = rec["during"]
        out["message"] = str(rec.get("message") or "")
    elif kind in ("note", "edit"):
        out["text"] = str(rec.get("text") or "")
        if rec.get("source") == "spoken":
            out["spoken"] = True
            if rec.get("engine"):
                out["speech_engine"] = str(rec["engine"])
        if rec.get("review"):
            out["added_in_review"] = True
    return out


def build_record(session_id: str) -> dict:
    """Everything the hand-in holds, and the only source of both its files."""
    s = notebook.read_session(session_id)
    course = s.get("course")
    if not isinstance(course, dict):
        raise notebook.DiaryError("Only a course session can be handed in. Export a diary to Markdown instead.")
    chosen = [k for k in notebook.COURSE_KINDS if k in (course.get("record") or [])]
    shown: dict[str, int] = {}
    entries = [_entry(r, i, shown) for i, r in enumerate(s["records"], 1)]
    stops = [r.get("at") for r in s["records"] if r.get("type") == "event" and r.get("kind") == "stop"]
    record: dict[str, Any] = {
        "format": FORMAT,
        "about": list(ABOUT),
        "course": str(course.get("course") or ""),
        "assignment": str(course.get("assignment") or ""),
        "started": _iso(s.get("started_at") or 0),
        "stopped": _iso(stops[-1]) if stops else None,
        "recorded": [KIND_WORDS[k] for k in chosen],
        "not_recorded": [KIND_WORDS[k] for k in notebook.COURSE_KINDS if k not in chosen],
        "ai_assistant": "off",
        "made_by": f"PsyNeuView {__version__}",
        "entries": entries,
    }
    return tilde(record)


# ── record.yaml ────────────────────────────────────────────────────────


class _Dumper(yaml.SafeDumper):
    pass


def _str(dumper: yaml.SafeDumper, text: str):
    # Code and notes as readable blocks; PyYAML quotes what a block can't hold.
    return dumper.represent_scalar("tag:yaml.org,2002:str", text, style="|" if "\n" in text else None)


def _list(dumper: yaml.SafeDumper, items: list):
    # A vector on one line, anything longer an item a line.
    short = all(isinstance(i, (int, float)) or (isinstance(i, str) and len(i) < 12) for i in items)
    return dumper.represent_sequence("tag:yaml.org,2002:seq", items, flow_style=short)


_Dumper.add_representer(str, _str)
_Dumper.add_representer(list, _list)


def record_yaml(record: dict) -> str:
    head = "# The record of a course session in PsyNeuView: the same entries as report.html,\n# with every saved version of the code in full.\n"
    return head + yaml.dump(record, Dumper=_Dumper, sort_keys=False, allow_unicode=True, width=100)


# ── report.html ────────────────────────────────────────────────────────

#: Control characters, and the ones that hide text or change its direction.
_HIDDEN = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2060-\u2069\ufeff\ud800-\udfff]")


def _h(value: Any) -> str:
    """Any text from the record, safe to put in the page."""
    text = str(value).replace("\r\n", "\n")
    return escape(_HIDDEN.sub(lambda m: f"[U+{ord(m.group()):04X}]", text), quote=True)


_CSS = """
:root { color-scheme: light; }
body { margin: 0 auto; max-width: 52rem; padding: 1.5rem; background: #fff; color: #000;
  font: 1rem/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; overflow-wrap: anywhere; }
h1 { font-size: 1.6rem; line-height: 1.25; margin: 0 0 1rem; }
h2 { font-size: 1.25rem; margin: 2rem 0 .5rem; border-bottom: 2px solid #000; }
h3 { font-size: 1rem; margin: 0 0 .25rem; }
h1, h2, h3, caption { break-after: avoid; }
p { margin: .25rem 0 .5rem; }
ol.entries { list-style: none; margin: 0; padding: 0; }
ol.entries > li { margin: 1rem 0; padding: 0 0 0 .75rem; border-left: 3px solid #767676; }
ol.entries > li.error { border-left: 6px double #000; }
ol.entries > li.note { border-left-style: dashed; }
pre, blockquote { margin: .25rem 0 .5rem; padding: .5rem; border: 1px solid #767676; white-space: pre-wrap; }
pre { font: .8125rem/1.45 ui-monospace, Menlo, Consolas, monospace; tab-size: 4; }
pre ins, pre del { text-decoration: none; font-weight: 700; }
table { border-collapse: collapse; margin: .5rem 0; }
caption { text-align: left; font-weight: 600; }
th, td { border: 1px solid #767676; padding: .2rem .5rem; text-align: left; vertical-align: top; }
tr { break-inside: avoid; }
@page { margin: 18mm; }
@media print { body { max-width: none; padding: 0; font-size: 10.5pt; } pre { font-size: 8.5pt; } }
"""

#: No script, nothing loaded, nowhere to send a form: only the page's own style.
_POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"


def _clock(iso: str, *, full: bool = False) -> str:
    """A time as a person reads it, in a ``<time>`` that keeps the exact one."""
    t = time.strptime(iso[:19], "%Y-%m-%dT%H:%M:%S")
    hour = f"{t.tm_hour % 12 or 12}:{t.tm_min:02d}:{t.tm_sec:02d} {'AM' if t.tm_hour < 12 else 'PM'}"
    day = f"{time.strftime('%B' if full else '%b', t)} {t.tm_mday}" + (f", {t.tm_year}" if full else "")
    return f'<time datetime="{_h(iso)}">{day}, {hour}</time>'


def _base(path: Any) -> str:
    return re.split(r"[\\/]", str(path or ""))[-1]


def _value(v: Any) -> str:
    if isinstance(v, list):
        return "[" + ", ".join(_value(x) for x in v) + "]"
    return str(v)


def _table(caption: str, names: list, rows: list[list]) -> str:
    head = "".join(f'<th scope="col">{_h(n)}</th>' for n in names)
    body = "".join(
        f'<tr><th scope="row">{i}</th>' + "".join(f"<td>{_h(_value(c))}</td>" for c in row) + "</tr>\n"
        for i, row in enumerate(rows)
    )
    return (f'<table><caption>{_h(caption)}</caption>\n<thead><tr><th scope="col">Trial</th>{head}</tr></thead>\n'
            f"<tbody>{body}</tbody></table>\n")


def _run_html(e: dict) -> str:
    facts = []
    n = e.get("num_trials")
    if n is not None:
        facts.append(f"{n} trial{'' if n == 1 else 's'}")
    if e.get("execution_mode"):
        facts.append(f"execution mode {e['execution_mode']}")
    if e.get("duration_ms") is not None:
        facts.append(f"took {e['duration_ms'] / 1000:.2f} seconds")
    out = f"<p>{_h(', '.join(facts))}.</p>\n" if facts else ""
    inputs = e.get("inputs") or {}
    if inputs:
        count = max((len(v) for v in inputs.values() if isinstance(v, list)), default=0)
        rows = [[v[i] if isinstance(v, list) and i < len(v) else "" for v in inputs.values()] for i in range(count)]
        out += _table("Inputs" + (f" (the first {count} of {n} trials)" if n and count < n else ""), list(inputs), rows)
    trials = e.get("trials") or []
    if trials:
        width = max(len(t) for t in trials)
        outputs = e.get("outputs") or []
        names = [outputs[i] if i < len(outputs) else f"output {i}" for i in range(width)]
        out += _table("Results" + (f" (the first {len(trials)} of {n} trials)" if n and len(trials) < n else ""),
                      names, [[t[i] if i < len(t) else "" for i in range(width)] for t in trials])
    return out


def _diff_html(old: str, new: str) -> str:
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm="", n=3))[2:]
    out = []
    for line in lines:
        tag = {"+": "ins", "-": "del"}.get(line[:1])
        out.append(f"<{tag}>{_h(line)}</{tag}>" if tag else _h(line))
    return "<pre>" + "\n".join(out) + "</pre>\n"


def _lines(numbers: list[int]) -> str:
    """"line 3", "lines 3 and 7", "lines 3, 7 and 9"."""
    words = [str(n) for n in numbers]
    return f"line {words[0]}" if len(words) == 1 else f"lines {', '.join(words[:-1])} and {words[-1]}"


def _hidden_html(e: dict) -> str:
    hidden = e.get("home_folder_written_as_tilde_on_lines")
    if not hidden:
        return ""
    return (f"<p>On {_lines(hidden)} a home folder is written as ~ here. "
            "The student's own file has the full path.</p>\n")


_EVENTS = {"started": "Recording started", "paused": "Recording paused", "resumed": "Recording resumed", "stopped": "Recording stopped"}
_DURING = {"open": "while opening", "run": "while running", "learn": "while training", "save": "while saving", "edit": "in the model"}


def report_html(record: dict) -> str:
    entries = record["entries"]
    title = f"{record['assignment']}, {record['course']}"
    body: list[str] = []
    #: Each file's last code so far, and the entry that showed it whole.
    last: dict[str, tuple[int, str]] = {}
    whole: dict[str, int] = {}
    code_of: dict[int, str] = {}
    for e in entries:
        kind, n, name = e["kind"], e["number"], _base(e.get("file"))
        what, inner = _EVENTS.get(kind, kind), ""
        if kind == "open":
            what = f"Opened {name}"
            inner = f"<p>File: <code>{_h(e.get('file', ''))}</code></p>\n"
        elif kind == "save":
            what = f"Saved {name}"
            path = str(e.get("file") or "")
            inner = f"<p>File: <code>{_h(path)}</code></p>\n" if path not in last else ""
            same = e.get("same_code_as_entry")
            code = e.get("code", code_of.get(same) if same else None)
            if code is None:
                inner += f"<p>The code of this save isn't here: {_h(e.get('code_missing', 'it is not kept'))}.</p>\n"
            else:
                code_of[n] = code
                inner += _hidden_html(e)
                before = last.get(path)
                if before and before[1] == code and not same and e.get("home_folder_written_as_tilde_on_lines"):
                    inner += f"<p>The same as the save in entry {before[0]}, except perhaps in a path written as ~.</p>\n"
                elif before and before[1] == code:
                    inner += f"<p>No change since the save in entry {before[0]}.</p>\n"
                elif before:
                    inner += (f"<p>What changed since the save in entry {before[0]}. "
                              "Lines starting with + were added, lines starting with - were removed.</p>\n")
                    inner += _diff_html(before[1], code)
                else:
                    inner += f"<p>The code, in full:</p>\n<pre>{_h(code)}</pre>\n"
                    whole[path] = n
                last[path] = (n, code)
        elif kind == "run":
            what = f"Ran {e.get('composition') or name or 'the model'}" + (f" in {name}" if name and e.get("composition") else "")
            inner = _run_html(e)
        elif kind == "error":
            what = f"Error {_DURING.get(e.get('during', ''), '')}".strip() + (f", line {e['line']}" if e.get("line") else "")
            inner = f"<pre>{_h(e.get('message', ''))}</pre>\n"
        elif kind == "edit":
            what = "Edit"
            inner = f"<p>{_h(e.get('text', ''))}</p>\n"
        elif kind == "note":
            said = "spoken" + (f", {e['speech_engine']}" if e.get("speech_engine") else "") if e.get("spoken") else ""
            when = "added in review, after recording stopped" if e.get("added_in_review") else ""
            extra = "; ".join(x for x in (said, when) if x)
            what = "Student's note" + (f" ({extra})" if extra else "")
            inner = f"<blockquote>{_h(e.get('text', ''))}</blockquote>\n"
        css = kind if kind in ("error", "note") else "entry"
        body.append(f'<li class="{css}">\n<h3>{n}. {_h(what)}</h3>\n<p>{_clock(e["time"])}</p>\n{inner}</li>\n')

    counts = [(w, sum(1 for e in entries if e["kind"] == k)) for k, w in
              (("open", "Models opened"), ("edit", "Edits"), ("save", "Saves"), ("run", "Runs"), ("error", "Errors"), ("note", "Notes"), ("paused", "Pauses"))]
    rows = [
        ("Course", _h(record["course"])), ("Assignment", _h(record["assignment"])),
        ("Started", _clock(record["started"], full=True)),
        ("Stopped", _clock(record["stopped"], full=True) if record["stopped"] else "Not yet: this session is still active"),
        ("What was recorded", _h("; ".join(record["recorded"]))),
        ("What was not", _h("; ".join(record["not_recorded"]) or "none of the choices were left out")),
        *((w, str(n)) for w, n in counts if n),
        ("Made by", _h(record["made_by"])),
    ]
    summary = "".join(f'<tr><th scope="row">{k}</th><td>{v}</td></tr>\n' for k, v in rows)
    final = ""
    for path, (n, code) in last.items():
        final += f"<h3>{_h(_base(path) or "Model")}</h3>\n"
        final += (f"<p>Saved once, in entry {n}, where its code is shown in full.</p>\n" if whole.get(path) == n
                  else f"<p>As saved in entry {n}:</p>\n<pre>{_h(code)}</pre>\n")
    return (
        '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        f'<meta http-equiv="Content-Security-Policy" content="{_POLICY}">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>Hand-in report: {_h(title)}</title>\n<style>{_CSS}</style>\n</head>\n<body>\n"
        f"<header><h1>Hand-in report: {_h(title)}</h1></header>\n<main>\n"
        f'<section aria-labelledby="summary"><h2 id="summary">Summary</h2>\n<table>\n{summary}</table></section>\n'
        '<section aria-labelledby="about"><h2 id="about">About this record</h2>\n'
        + "".join(f"<p>{_h(a)}</p>\n" for a in record["about"])
        + f'</section>\n<section aria-labelledby="record"><h2 id="record">The record, oldest first</h2>\n<ol class="entries">\n{"".join(body)}</ol></section>\n'
        + (f'<section aria-labelledby="final"><h2 id="final">The code as last saved</h2>\n{final}</section>\n' if final else "")
        + "</main>\n</body>\n</html>\n"
    )


# ── The zip ────────────────────────────────────────────────────────────


def _files(record: dict) -> list[tuple[str, str]]:
    """The zip's files, in order: all of them."""
    return [(REPORT_NAME, report_html(record)), (RECORD_NAME, record_yaml(record))]


def _encode(text: str) -> bytes:
    return text.encode("utf-8", "replace")


def _digest(files: list[tuple[str, str]]) -> str:
    h = hashlib.sha256()
    for name, text in files:
        h.update(f"{name}\0".encode() + _encode(text) + b"\0")
    return h.hexdigest()


def _filename(record: dict) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", f"{record['course']} {record['assignment']}").strip("-").lower()[:60].strip("-")
    return f"hand-in-{slug or 'course'}-{record['started'][:10]}.zip"


def preview(session_id: str) -> dict:
    """What an export would hold now, in full, for the student to read."""
    record = build_record(session_id)
    files = _files(record)
    return {
        "filename": _filename(record),
        "digest": _digest(files),
        "ready": record["stopped"] is not None,
        # For the review: code the hand-in shows differently from the file.
        "hidden_homes": [
            {"entry": e["number"], "file": _base(e.get("file")), "lines": _lines(e["home_folder_written_as_tilde_on_lines"])}
            for e in record["entries"] if e.get("home_folder_written_as_tilde_on_lines")
        ],
        "files": [{"name": n, "bytes": len(_encode(t)), "text": t} for n, t in files],
    }


def export(session_id: str, digest: str) -> tuple[str, bytes]:
    """The zip's name and bytes. The session must have stopped, and the record
    must be the one whose preview had ``digest``."""
    record = build_record(session_id)
    if record["stopped"] is None:
        raise notebook.DiaryError("Stop the session before handing it in.")
    files = _files(record)
    if digest != _digest(files):
        raise notebook.DiaryError("The record has changed since you reviewed it. Look through it again, then export.")
    # The session's end, not now: the same record gives the same zip.
    stamp = time.strptime(record["stopped"][:19], "%Y-%m-%dT%H:%M:%S")[:6]
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files:
            info = zipfile.ZipInfo(name, date_time=(max(stamp[0], 1980), *stamp[1:]))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, _encode(text))
    return _filename(record), out.getvalue()


def save_to(session_id: str, digest: str, destination: str) -> dict:
    """Write the zip where the student chose, in the Mac app's save panel
    (which has asked about replacing a file already there)."""
    target = Path(os.path.expanduser(destination))
    if not target.is_absolute() or target.suffix.lower() != ".zip":
        raise notebook.DiaryError("Choose a place to save a .zip file.", 400)
    if target.is_dir() or not target.parent.is_dir():
        raise notebook.DiaryError("That folder doesn't exist. Choose another place to save the file.", 400)
    _, data = export(session_id, digest)
    part = target.with_name(f".{target.name}.part")
    try:
        part.write_bytes(data)
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)
    return {"saved": str(target), "bytes": len(data)}
