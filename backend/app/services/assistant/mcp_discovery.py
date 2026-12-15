"""How the MCP command finds the running backend (#201).

The Mac app may start the backend on a different port each time, so the
setup the user pastes names no address. Instead the backend writes a small
**discovery file** while its assistant is on with a subscription over MCP chosen
(written when it is turned on or at a start that finds it on, removed when it
is turned off; off means absent, #557), and the MCP command
(``app/mcp_server.py``) reads it on every request:

``{"pid": 12345, "port": 8353, "host": "127.0.0.1", "version": "0.6.16", "started": 1764000000.0}``

Where it lives, in order:

1. ``PSYNEUVIEW_MCP_DISCOVERY_FILE``, when set (both sides read it);
2. beside the preferences file when that is redirected
   (``PSYNEUVIEW_CONFIG_FILE``: the e2e harness, the Mac test app, a trial
   run), so a test backend never takes over the real one's file; the setup
   text then carries ``PSYNEUVIEW_MCP_DISCOVERY_FILE`` so the command looks
   there;
3. else ``~/.psyneuview/mcp-backend.json``, with the other app data.

The file holds no secret, but it is written readable and writable by the
user only (``0600``, made that way, never widened), and the command refuses
one that isn't: a file another account could write could point the token at
another program. The command also checks that the pid is alive and the
address is this machine, and says plainly when PsyNeuView isn't running, or
is running with its assistant off (#558: no file, but a PsyNeuView server of
this user's is running).

**One holder at a time.** Several backends may run at once (a developer's
checkouts, the Mac app). The first live one keeps the file; a later one
takes it over only when the holder has stopped. A backend removes the file
when it stops, but only while the file still names it.

Standard library only (``mcp_clients.py`` too), so the MCP command starts fast.
"""

from __future__ import annotations

import json
import os
import stat
import time
from pathlib import Path

from app.services.assistant.mcp_clients import MCP_CLIENTS

DISCOVERY_ENV = "PSYNEUVIEW_MCP_DISCOVERY_FILE"
CONFIG_ENV = "PSYNEUVIEW_CONFIG_FILE"  # app_config.CONFIG_ENV, without importing it
FILE_NAME = "mcp-backend.json"
LOOPBACK = {"127.0.0.1", "::1", "localhost"}


class NotFound(Exception):
    """No running PsyNeuView could be found; the message is for the user."""


def default_path() -> Path:
    return Path.home() / ".psyneuview" / FILE_NAME


def path() -> Path:
    """Where this process writes (the backend) or reads (the MCP command)."""
    override = os.environ.get(DISCOVERY_ENV, "").strip()
    if override:
        return Path(override).expanduser()
    config = os.environ.get(CONFIG_ENV, "").strip()
    if config:
        return Path(config).expanduser().parent / FILE_NAME
    return default_path()


def is_default() -> bool:
    return path() == default_path()


def pid_alive(pid: int) -> bool:
    """Whether a process with this pid exists and belongs to this user."""
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return False  # someone else's process: not ours, so not PsyNeuView
    return True


# ── the backend's side ───────────────────────────────────────────────────


def _read_raw(p: Path) -> dict | None:
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


def write(port: int, version: str = "", *, pid: int | None = None, force: bool = False) -> bool:
    """Write the file for this backend unless another live backend holds it.
    True when the file now names this one. Never raises: a backend starts
    whether or not it could write it."""
    pid = os.getpid() if pid is None else pid
    p = path()
    try:
        held = _read_raw(p)
        if held and not force:
            other = held.get("pid")
            if isinstance(other, int) and other != pid and pid_alive(other):
                return False
            if other == pid and held.get("port") == port:
                return True
        p.parent.mkdir(parents=True, exist_ok=True)
        body = json.dumps({"pid": pid, "port": int(port), "host": "127.0.0.1", "version": version, "started": time.time()})
        tmp = p.with_name(f".{p.name}.{pid}.tmp")
        try:
            tmp.unlink()
        except FileNotFoundError:
            pass
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            os.fchmod(fd, 0o600)  # whatever the umask
            os.write(fd, body.encode("utf-8"))
        finally:
            os.close(fd)
        os.replace(tmp, p)
        return True
    except OSError:
        return False


def remove(*, pid: int | None = None) -> None:
    """Remove the file if it still names this backend."""
    pid = os.getpid() if pid is None else pid
    p = path()
    held = _read_raw(p)
    if held and held.get("pid") == pid:
        try:
            p.unlink()
        except OSError:
            pass


# ── the MCP command's side ───────────────────────────────────────────────

#: What a PsyNeuView server's command line holds, however it was started
#: (the Mac app, ``make``, a developer's own ``uvicorn``).
SERVER_MARK = "app.main:app"

NOT_RUNNING = "PsyNeuView isn't running. Start PsyNeuView and try again."
ASSISTANT_OFF = (
    "PsyNeuView is running, but its AI assistant isn't on with a subscription chosen, so this program can't "
    "connect. In PsyNeuView, open Settings ▸ AI assistant, choose "
    + " or ".join(f'"{c.choice}"' for c in MCP_CLIENTS.values())
    + " under Which agent, whichever this program is, and turn on Use an AI assistant. If there's no AI "
    "assistant section, turn it on first in Settings ▸ Developer and restart PsyNeuView."
)


def server_running() -> bool:
    """Whether a PsyNeuView server of this user's is running (#558): a
    process of this user's whose command line runs ``app.main:app``. Only
    to choose the message when there's no discovery file; nothing is sent
    to it. False when it can't be told."""
    import subprocess

    try:
        out = subprocess.run(["ps", "-U", str(os.getuid()), "-o", "pid=,args="], capture_output=True,
                             text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    me = os.getpid()
    for line in out.splitlines():
        pid, _, args = line.strip().partition(" ")
        if pid.isdigit() and int(pid) != me and SERVER_MARK in args:
            return True
    return False


def _not_found(detail: str = "") -> NotFound:
    if server_running():
        return NotFound(ASSISTANT_OFF)
    return NotFound(f"{NOT_RUNNING}{(' ' + detail) if detail else ''}")


def find_url() -> str:
    """``http://127.0.0.1:<port>`` of the running backend, or ``NotFound``
    with a reason the user can act on."""
    p = path()
    try:
        st = os.stat(p, follow_symlinks=False)
    except FileNotFoundError:
        # No file: PsyNeuView isn't running, or its assistant is off (#558).
        raise _not_found() from None
    except OSError as e:
        raise NotFound(f"couldn't read {p}: {e.strerror or e}") from None
    if not stat.S_ISREG(st.st_mode):
        raise NotFound(f"{p} isn't a plain file; delete it and restart PsyNeuView")
    if st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise NotFound(f"{p} must belong to you and be readable by you only; delete it and restart PsyNeuView")
    data = _read_raw(p)
    if data is None:
        raise NotFound(f"{p} is unreadable; restart PsyNeuView")
    pid, port, host = data.get("pid"), data.get("port"), data.get("host", "127.0.0.1")
    if not isinstance(pid, int) or not isinstance(port, int) or not 0 < port < 65536:
        raise NotFound(f"{p} is malformed; restart PsyNeuView")
    if host not in LOOPBACK:
        raise NotFound(f"{p} names {host!r}, not this machine; delete it and restart PsyNeuView")
    if not pid_alive(pid):
        raise _not_found(f"(The last one, process {pid}, has stopped.)")
    return f"http://127.0.0.1:{port}"
