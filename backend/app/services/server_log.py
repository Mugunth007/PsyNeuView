"""PsyNeuView's own recent log lines, for the browser's View server log (#729).

Inside the Mac app, Help ▸ View Logs opens the app's Logs window. In a browser
there is no such window, so the page shows the server's own lines instead:
the ``app.*`` loggers (#864), kept in memory, the last ``KEEP`` only.

Diagnostics privacy (#1287): this may say anything about PsyNeuView and
PsyNeuLink, their installs, settings and the system, and nothing about the
user's own files or who they are. So every line is cleaned before it is kept:

* paths inside PsyNeuView's or PsyNeuLink's own folders stay, with the home
  folder shown as ``~``;
* any other path (a model file, a project folder) becomes ``<file>``;
* email addresses and anything that looks like a token or key are removed.

Only ``app.*`` records are kept: uvicorn's access lines, which carry request
URLs, are not. A restart starts afresh; nothing is written to disk.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
from collections import deque
from pathlib import Path

KEEP = 500
"""How many lines are kept."""

DEFAULT_LINES = 200
"""How many the page asks for unless it says."""

_lock = threading.Lock()
_lines: deque[dict] = deque(maxlen=KEEP)

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# GitHub tokens, Anthropic/OpenAI-style keys, and "token=…", "key: …" pairs.
_TOKEN = re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,})")
_SECRET_PAIR = re.compile(
    r"(?i)\b(token|secret|password|api[_-]?key|authorization)(\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|\S+)"
)
# An absolute path (POSIX or Windows), or one under ~.
_PATH = re.compile(r"(?:~|[A-Za-z]:\\|/)(?:[^\s'\"(),;:\[\]{}<>]*)")


def _own_folders() -> list[str]:
    """PsyNeuView's and PsyNeuLink's own folders: their paths are about the
    install, not the user, so they stay."""
    here = Path(__file__).resolve()
    repo = here.parents[3]  # backend/app/services/server_log.py -> the checkout
    folders = [str(repo), str(Path.home() / ".psyneuview")]
    try:
        import importlib.util

        spec = importlib.util.find_spec("psyneulink")
        if spec and spec.origin:
            folders.append(str(Path(spec.origin).resolve().parents[1]))
    except Exception:  # noqa: BLE001 — a missing PsyNeuLink is not this module's business
        pass
    import sys

    folders += [sys.prefix, sys.base_prefix]
    return sorted({f.rstrip(os.sep) for f in folders if f}, key=len, reverse=True)


_OWN: list[str] | None = None


def _own() -> list[str]:
    global _OWN
    if _OWN is None:
        _OWN = _own_folders()
    return _OWN


def _home_as_tilde(path: str) -> str:
    home = str(Path.home())
    return "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path


def clean(text: str, own: list[str] | None = None) -> str:
    """``text`` with the user's own paths, addresses and secrets taken out."""
    own = _own() if own is None else own
    home = str(Path.home())
    text = _TOKEN.sub("<secret>", text)
    text = _SECRET_PAIR.sub(lambda m: f"{m.group(1)}{m.group(2)}<secret>", text)
    text = _EMAIL.sub("<email>", text)

    def path(m: re.Match[str]) -> str:
        p = m.group(0)
        if p in ("/", "~") or len(p) < 2:
            return p
        # URL paths ("/api/…") are PsyNeuView's own routes, not files.
        if p.startswith("/api/") or p.startswith("//"):
            return p
        absolute = home + p[1:] if p.startswith("~") else p
        for folder in own:
            if absolute == folder or absolute.startswith(folder + os.sep):
                return _home_as_tilde(absolute)
        return "<file>"

    return _PATH.sub(path, text)


class _Keep(logging.Handler):
    """Keeps each ``app.*`` record, cleaned."""

    _psyneuview_server_log = True

    def emit(self, record: logging.LogRecord) -> None:
        try:
            message = record.getMessage()
            if record.exc_info and record.exc_info[1] is not None:
                message += f" ({type(record.exc_info[1]).__name__})"
            entry = {
                "time": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(record.created)),
                "level": record.levelname,
                "logger": record.name,
                "message": clean(message),
            }
            with _lock:
                _lines.append(entry)
        except Exception:  # noqa: BLE001 — logging must never raise
            self.handleError(record)


def install(logger: logging.Logger | None = None) -> None:
    """Start keeping the ``app`` logger's lines. Idempotent."""
    target = logger or logging.getLogger("app")
    if not any(getattr(h, "_psyneuview_server_log", False) for h in target.handlers):
        target.addHandler(_Keep())


def recent(limit: int = DEFAULT_LINES) -> list[dict]:
    """The last ``limit`` lines, oldest first."""
    limit = max(1, min(int(limit), KEEP))
    with _lock:
        return list(_lines)[-limit:]


def clear() -> None:
    """For tests."""
    with _lock:
        _lines.clear()
