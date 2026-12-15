"""A test run may not write the developer's real PsyNeuView data (#738).

The e2e harness runs the backend with a temporary home, so everything the
app keeps under ``~`` goes to a throwaway folder. What it can't redirect is
a path that names the real home outright: a managed PsyNeuLink copy the
harness reuses read-only, a folder found from the user's account rather
than ``$HOME``, a path someone writes by hand. This guard catches those.

When ``PSYNEUVIEW_TEST_FORBIDDEN_WRITES`` names folders or files (separated
by ``os.pathsep``), an audit hook (PEP 578) refuses every attempt to create,
change, move or remove anything inside them, raising ``PermissionError``
before the operating system is asked, and appends one JSON line per attempt
to ``PSYNEUVIEW_TEST_FORBIDDEN_WRITES_LOG``. The harness's global teardown
fails the run if that file has a line in it, naming each path and where in
the code the write came from. Reading is untouched.

Installed by the server at startup (``app.main``) and by every model worker
(``sandbox_worker``), the processes that run PsyNeuView's code. Only ever on
when the variable is set; the app never sets it, only the e2e harness. An
audit hook can't be removed, which is the point, and costs a dictionary
lookup per audited event, so it stays out of real use.
"""

from __future__ import annotations

import json
import os
import sys
import time
import traceback

FORBIDDEN_ENV = "PSYNEUVIEW_TEST_FORBIDDEN_WRITES"
LOG_ENV = "PSYNEUVIEW_TEST_FORBIDDEN_WRITES_LOG"

_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND

# Audit events that change the file system, and which arguments are the
# paths changed (the source of a rename or move goes away, so it counts).
_PATH_ARGS: dict[str, tuple[int, ...]] = {
    "os.mkdir": (0,),
    "os.remove": (0,),
    "os.rmdir": (0,),
    "os.rename": (0, 1),
    "os.link": (1,),
    "os.symlink": (1,),
    "os.truncate": (0,),
    "os.chmod": (0,),
    "os.chown": (0,),
    "os.chflags": (0,),
    "os.utime": (0,),
    "os.setxattr": (0,),
    "os.removexattr": (0,),
    "shutil.rmtree": (0,),
    "shutil.copyfile": (1,),
    "shutil.copymode": (1,),
    "shutil.copystat": (1,),
    "shutil.copytree": (1,),
    "shutil.move": (0, 1),
    "shutil.unpack_archive": (1,),
}

#: A folder name the e2e probe writes into (``/api/test/real-home-guard``):
#: refused like any other path, but not logged as a violation.
PROBE_NAME = ".pnv-real-home-guard-probe-738"

_installed = False
_roots: tuple[str, ...] = ()
_log_path: str | None = None
_busy = False


def _norm(p: object) -> str | None:
    """An absolute path for ``p``, or None when it isn't a path (a file
    descriptor, say)."""
    if isinstance(p, int) or p is None:
        return None
    try:
        text = os.fsdecode(p)
    except TypeError:
        return None
    return os.path.normpath(os.path.abspath(os.path.expanduser(text)))


def forbidden_roots(value: str | None = None) -> tuple[str, ...]:
    """The folders and files named in ``PSYNEUVIEW_TEST_FORBIDDEN_WRITES``,
    each as written and as resolved (so ``/var`` and ``/private/var`` both count)."""
    raw = os.environ.get(FORBIDDEN_ENV, "") if value is None else value
    out: list[str] = []
    for part in raw.split(os.pathsep):
        n = _norm(part.strip()) if part.strip() else None
        if n is None:
            continue
        out.append(n)
        real = os.path.realpath(n)
        if real != n:
            out.append(real)
    return tuple(dict.fromkeys(out))


def is_forbidden(path: object, roots: tuple[str, ...] | None = None) -> bool:
    """True when ``path`` is one of ``roots`` or inside one."""
    n = _norm(path)
    if n is None:
        return False
    for root in _roots if roots is None else roots:
        if n == root or n.startswith(root.rstrip(os.sep) + os.sep):
            return True
    return False


def _opens_for_writing(args: tuple) -> bool:
    # "open" is (path, mode, flags): mode is the text mode for open() and
    # None for os.open(), whose flags then say.
    mode, flags = (args[1] if len(args) > 1 else None), (args[2] if len(args) > 2 else 0)
    if isinstance(mode, str):
        return any(c in mode for c in "wax+")
    return isinstance(flags, int) and bool(flags & _WRITE_FLAGS)


def _record(event: str, path: str) -> None:
    global _busy
    if not _log_path or _busy or PROBE_NAME in path:
        return
    _busy = True
    try:
        frames = [f"{os.path.basename(f.filename)}:{f.lineno} {f.name}"
                  for f in traceback.extract_stack()[:-3][-6:]]
        line = json.dumps({"event": event, "path": path, "pid": os.getpid(), "at": time.time(),
                           "argv0": os.path.basename(sys.argv[0]) if sys.argv else "", "stack": frames})
        with open(_log_path, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:  # noqa: BLE001 — the refusal below still happens
        pass
    finally:
        _busy = False


def _hook(event: str, args: tuple) -> None:
    if event == "open":
        if not args or not _opens_for_writing(args):
            return
        paths: tuple = (args[0],)
    else:
        idx = _PATH_ARGS.get(event)
        if idx is None:
            return
        paths = tuple(args[i] for i in idx if i < len(args))
    for p in paths:
        if is_forbidden(p):
            n = _norm(p) or str(p)
            _record(event, n)
            raise PermissionError(f"test run: writing under the real home is refused ({event} {n}); see #738")


def install() -> bool:
    """Arm the guard if the harness asked for it. Safe to call more than once."""
    global _installed, _roots, _log_path
    if _installed:
        return True
    roots = forbidden_roots()
    if not roots:
        return False
    _roots = roots
    _log_path = os.environ.get(LOG_ENV) or None
    sys.addaudithook(_hook)
    _installed = True
    return True


def armed() -> bool:
    return _installed
