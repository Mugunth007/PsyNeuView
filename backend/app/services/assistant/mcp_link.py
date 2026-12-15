"""A subscription over MCP (#201, #745): the backend's side of the connection.

With the agent set to one of ``mcp_clients.MCP_CLIENTS`` (Claude, through
Claude Desktop or Claude Code; ChatGPT, through Codex), no agent is called
from here. That program, signed in with the user's own subscription, launches
``python -m app.mcp_server`` (``app/mcp_server.py``), which calls the token
checked route group in ``app/api/assistant_mcp_routes.py``. This module holds
what those routes share, the same for every entry:

- **The connection tokens**, one per choice (``mcp_clients.py`` says why).
  Random, made on first use, kept in the Keychain like the API key (each an
  item of its own) and cached in this process. The MCP command sends its own
  on every request; without a known one the answer is 401, and with another
  choice's it is 403. A token is shown to the user only in Settings, to copy
  into the setup. Replacing it disconnects every client set up with the old
  one, and leaves the other choice's alone.
- **The page's context.** The built-in agent gets the open model with each
  message; here the page sends it whenever it changes (``PUT
  /api/assistant/mcp/context``). It is filtered by ``visibility`` when it
  arrives and again, with the settings as they are then, when a tool reads it.
- **One MCP session per choice**, kept in the session registry so the accept
  and reject routes find its proposals, and so the Assistant tab shows its tool calls and
  proposals like any other session's. Tool calls go through
  ``Session.call_tool``, the built-in agent's own dispatcher: the same
  allowlist, permission checks, events and log.
- **Limits.** There is no turn to end, so ``limits.tool_calls`` applies to
  any ``limits.minutes``-long stretch, whichever program made the calls.
  ``limits.max_tokens`` doesn't apply:
  PsyNeuView never sees the tokens, which the subscription pays for.
- **Last seen** and the client's name, per choice, and the tool calls in the
  current limit window, for the status line in Settings.
- **The discovery file** (``mcp_discovery.py``), so the MCP command finds
  this backend on whatever port it started on.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import secrets
import shlex
import sys
import threading
import time
from collections import deque
from collections.abc import Callable
from pathlib import Path

from app import __version__
from app.services.assistant import keys, mcp_clients, mcp_discovery
from app.services.assistant import log as assistant_log
from app.services.assistant import session as sessions

logger = logging.getLogger(__name__)

TOKEN_ENV = "PSYNEUVIEW_MCP_TOKEN"
URL_ENV = "PSYNEUVIEW_URL"
#: Set by the Mac app on the backend: a launcher at a path that survives app
#: updates, which the setup text then names (docs/ai-assistant/mcp.md).
LAUNCHER_ENV = "PSYNEUVIEW_MCP_LAUNCHER"
SCRIPT_NAME = "psyneuview-mcp"
SERVER_NAME = "psyneuview"
#: A client counts as connected when it was heard from this recently. The
#: MCP command says hello every ``HEARTBEAT_SECONDS``.
CONNECTED_SECONDS = 90
HEARTBEAT_SECONDS = 30

_lock = threading.Lock()
#: All by ``agent.type``: nothing of one choice is taken for another's.
_token_stores: dict[str, keys.KeyStore] = {}
_cached_tokens: dict[str, str] = {}
_last_seen: dict[str, float] = {}
_client_names: dict[str, str] = {}
_session_ids: dict[str, str] = {}
_page_context: dict | None = None
_calls: deque[float] = deque()


# ── the connection tokens ────────────────────────────────────────────────


def token_store(agent_type: str) -> keys.KeyStore:
    """The Keychain (an item per choice, beside the API key), or memory when
    the key store is (the browser tests)."""
    client = mcp_clients.MCP_CLIENTS[agent_type]
    if agent_type not in _token_stores:
        if os.environ.get(keys.STORE_ENV, "").strip().lower() == "memory":
            _token_stores[agent_type] = keys.MemoryStore()
        elif sys.platform == "darwin":
            _token_stores[agent_type] = keys.MacKeychain(account=client.token_account)
        else:
            _token_stores[agent_type] = keys.RefusingStore()
    return _token_stores[agent_type]


def use_token_stores(make: Callable[[], keys.KeyStore] | None) -> None:
    """Swap every store for one ``make`` returns (tests); ``None`` goes back
    to the platform default."""
    with _lock:
        _token_stores.clear()
        _cached_tokens.clear()
        if make is not None:
            _token_stores.update({agent_type: make() for agent_type in mcp_clients.MCP_CLIENTS})


def _read_token(agent_type: str) -> str | None:
    with _lock:
        if agent_type not in _cached_tokens:
            token = token_store(agent_type).get()
            if not token:
                return None
            _cached_tokens[agent_type] = token
        return _cached_tokens[agent_type]


def get_or_create_token(agent_type: str) -> str:
    """The choice's token, made on first use. Raises ``keys.NoSecureStore``
    where there's nowhere safe to keep it."""
    return _read_token(agent_type) or new_token(agent_type)


def new_token(agent_type: str) -> str:
    """A fresh token; any client set up with the old one is refused from now on."""
    token = secrets.token_urlsafe(32)
    with _lock:
        token_store(agent_type).set(token)
        _cached_tokens[agent_type] = token
    return token


def client_for_token(presented: str | None, chosen: str = "") -> mcp_clients.McpClient | None:
    """Whose token ``presented`` is, or ``None``. Constant-time comparisons;
    a choice with no token stored matches nothing. ``chosen``, the choice in
    use, is compared first: its token is cached, so a working client never
    waits for the Keychain to say another choice has none."""
    if not presented:
        return None
    given = presented.encode("utf-8")
    for agent_type in sorted(mcp_clients.MCP_CLIENTS, key=lambda t: t != chosen):
        expected = _read_token(agent_type)
        if expected and hmac.compare_digest(given, expected.encode("utf-8")):
            return mcp_clients.MCP_CLIENTS[agent_type]
    return None


# ── last seen ────────────────────────────────────────────────────────────


def touch(agent_type: str, client: str = "") -> None:
    with _lock:
        _last_seen[agent_type] = time.time()
        if client:
            _client_names[agent_type] = client[:80]


def status(agent_type: str, settings: dict | None = None) -> dict:
    """Whether a client of this choice is connected, its name, and (given the
    settings) how many tool calls were made in the current
    ``limits.minutes`` window."""
    with _lock:
        last = _last_seen.get(agent_type)
        client = _client_names.get(agent_type, "")
    ago = None if last is None else max(0, int(time.time() - last))
    out = {"agent": agent_type, "connected": ago is not None and ago <= CONNECTED_SECONDS, "last_seen": last, "seconds_ago": ago, "client": client}
    if settings is not None:
        out["tool_calls"] = {
            "used": calls_in_window(settings),
            "limit": settings["limits"]["tool_calls"],
            "minutes": settings["limits"]["minutes"],
        }
    return out


# ── the discovery file ───────────────────────────────────────────────────


def startup_port(argv: list[str] | None = None, environ: dict | None = None) -> int:
    """The port uvicorn was told to use (``--port N``, ``--port=N`` or
    ``UVICORN_PORT``), else uvicorn's default. A best guess at start; the
    page's routes correct it from the real request (``claim``)."""
    argv = sys.argv if argv is None else argv
    environ = os.environ if environ is None else environ
    for i, arg in enumerate(argv):
        value = argv[i + 1] if arg == "--port" and i + 1 < len(argv) else arg[7:] if arg.startswith("--port=") else None
        if value is not None and value.isdigit():
            return int(value)
    value = str(environ.get("UVICORN_PORT", "")).strip()
    return int(value) if value.isdigit() else 8000


_claimed_port: int | None = None
_held_mtime: int | None = None


def claim(port: int) -> bool:
    """Write the discovery file for this backend unless another live one
    holds it. Cheap to call often: it touches the disk only when the port
    changed or this backend doesn't hold the file yet."""
    global _claimed_port
    if _claimed_port == port and _holds_file():
        return True
    ok = mcp_discovery.write(port, __version__)
    _claimed_port = port if ok else None
    return ok


def _holds_file() -> bool:
    global _held_mtime
    try:
        st = mcp_discovery.path().stat()
    except OSError:
        return False
    # Re-read only when it changed since last time.
    if _held_mtime == st.st_mtime_ns:
        return True
    held = mcp_discovery._read_raw(mcp_discovery.path())
    if held and held.get("pid") == os.getpid() and held.get("port") == _claimed_port:
        _held_mtime = st.st_mtime_ns
        return True
    return False


def wanted(settings: dict | None = None) -> bool:
    """Whether the discovery file should exist (#557): only while the
    assistant is on with one of these choices made. Off means absent, so
    nothing is written before the user has turned the assistant on."""
    if settings is None:
        from app.services.assistant import settings as assistant_settings
        settings = assistant_settings.get_settings()
    return bool(settings.get("enabled")) and mcp_clients.get((settings.get("agent") or {}).get("type")) is not None


def sync(settings: dict | None = None, port: int | None = None) -> bool:
    """Write the file or remove it to match the settings now (#557): after
    every settings change, so turning the assistant on writes it and
    turning it off, or choosing another agent, removes it at once. Never
    raises. True when this backend holds the file afterwards."""
    try:
        if wanted(settings):
            return claim(port if port is not None else (_claimed_port or startup_port()))
        release()
    except Exception:  # noqa: BLE001 - a settings change never fails on this
        logger.exception("couldn't update the MCP discovery file")
    return False


def claim_at_start() -> None:
    """At start, only while the assistant is on with one of these choices
    made (#557). Never raises."""
    sync(port=startup_port())


def release() -> None:
    """At shutdown: remove the file if it still names this backend."""
    global _claimed_port
    mcp_discovery.remove()
    _claimed_port = None


# ── the page's context ───────────────────────────────────────────────────


def set_page_context(context: dict | None, visibility: dict) -> None:
    global _page_context
    filtered = sessions.filter_context(context, visibility)
    with _lock:
        _page_context = filtered


def page_context() -> dict | None:
    """What the page last shared, or ``None`` if no page has yet."""
    with _lock:
        return None if _page_context is None else dict(_page_context)


# ── the session and its tool calls ───────────────────────────────────────


def session(agent_type: str) -> sessions.Session:
    """The choice's one MCP session, made when first needed and remade if
    the registry was cleared. Its own, so one program can't ask about the
    other's proposals."""
    with _lock:
        sid = _session_ids.get(agent_type)
    if sid is not None:
        try:
            return sessions.get_session(sid)
        except sessions.SessionNotFound:
            pass
    made = sessions.create_session(pinned=True)
    with _lock:
        _session_ids[agent_type] = made.id
    return made


def _drop_old(window: float, now: float) -> None:
    while _calls and now - _calls[0] > window:
        _calls.popleft()


def calls_in_window(settings: dict) -> int:
    """Tool calls in the last ``limits.minutes``: what the limit counts."""
    with _lock:
        _drop_old(settings["limits"]["minutes"] * 60, time.monotonic())
        return len(_calls)


def _over_limit(settings: dict) -> str | None:
    window = settings["limits"]["minutes"] * 60
    most = settings["limits"]["tool_calls"]
    now = time.monotonic()
    with _lock:
        _drop_old(window, now)
        if len(_calls) >= most:
            return f"the tool-call limit is reached ({most} in {settings['limits']['minutes']} minutes; Settings: AI assistant)"
        _calls.append(now)
    return None


def call_tool(name: str, args: object, settings: dict) -> dict:
    """Run one tool for the MCP client: ``{ok, content}``, the same text the
    built-in agent gets back."""
    s = session(settings["agent"]["type"])
    args = args if isinstance(args, dict) else {}
    limited = _over_limit(settings)
    if limited:
        s.emit("refused", tool=name, reason=limited)
        assistant_log.record(session_id=s.id, tool=name, args=args, allowed=False, summary=limited, approved_by="", keep_log=settings["keep_log"])
        return {"ok": False, "content": f"Refused: {limited}"}
    context = page_context()
    if context is None and name in ("read_open_model", "propose_app_edit"):
        reason = "PsyNeuView isn't open in a browser or the Mac app, so there's no open model yet"
        s.emit("refused", tool=name, reason=reason)
        assistant_log.record(session_id=s.id, tool=name, args=args, allowed=False, summary=reason, approved_by="", keep_log=settings["keep_log"])
        return {"ok": False, "content": f"Refused: {reason}"}
    ok, content = s.call_tool(name, args, context or {}, via="mcp")
    return {"ok": ok, "content": content}


# ── setup text ───────────────────────────────────────────────────────────


def backend_dir() -> Path:
    return Path(__file__).resolve().parents[3]


def command() -> tuple[str, list[str], dict]:
    """How the program should start the MCP command: ``(command, args, extra env)``.

    1. The Mac app's launcher (``PSYNEUVIEW_MCP_LAUNCHER``), a path that
       survives app updates, when it names an executable file;
    2. else the ``psyneuview-mcp`` console script beside this Python, which
       ``pip install -e backend`` puts there;
    3. else ``python -m app.mcp_server``, the fallback.

    In 2 and 3 ``PYTHONPATH`` names this backend, so the command is this
    checkout's code even when the environment's install is another one's.
    """
    launcher = os.environ.get(LAUNCHER_ENV, "").strip()
    if launcher and os.path.isfile(launcher) and os.access(launcher, os.X_OK):
        return launcher, [], {}
    pythonpath = {"PYTHONPATH": str(backend_dir())}
    script = Path(sys.executable).parent / SCRIPT_NAME
    if script.is_file() and os.access(script, os.X_OK):
        return str(script), [], pythonpath
    return sys.executable, ["-m", "app.mcp_server"], pythonpath


def setup(agent_type: str, token: str, port: int) -> dict:
    """What the user pastes into the program they chose. No address:
    the command finds the running backend through the discovery file, so the
    setup survives PsyNeuView starting on another port. Where the file isn't
    in its usual place (a redirected preferences file), its path is named."""
    cmd, args, extra = command()
    env = {TOKEN_ENV: token}
    if not mcp_discovery.is_default():
        env[mcp_discovery.DISCOVERY_ENV] = str(mcp_discovery.path())
    env.update(extra)
    return {
        "agent": agent_type,
        "url": f"http://127.0.0.1:{port}",
        "command": cmd,
        "args": args,
        "env_names": list(env),
        "discovery_file": str(mcp_discovery.path()),
        **_SETUP_TEXT[agent_type](cmd, args, env),
    }


def _claude_text(cmd: str, args: list[str], env: dict[str, str]) -> dict[str, str]:
    """The ``claude mcp add`` line and the claude_desktop_config.json snippet."""
    # The name comes first: -e/--env takes several values, so a name after
    # them is read as one more variable ("Invalid environment variable format").
    env_flags = " ".join(f"-e {shlex.quote(f'{k}={v}')}" for k, v in env.items())
    return {
        "claude_code": f"claude mcp add {SERVER_NAME} --transport stdio --scope user {env_flags} -- {shlex.join([cmd, *args])}",
        "claude_desktop": json.dumps({"mcpServers": {SERVER_NAME: {"command": cmd, "args": args, "env": env}}}, indent=2),
    }


def _codex_text(cmd: str, args: list[str], env: dict[str, str]) -> dict[str, str]:
    """The ``codex mcp add`` line and the ``config.toml`` tables, as OpenAI's
    Codex documentation gives them (docs/ai-assistant/mcp.md names the pages)."""
    env_flags = " ".join(f"--env {shlex.quote(f'{k}={v}')}" for k, v in env.items())
    lines = [
        f"[mcp_servers.{SERVER_NAME}]",
        f"command = {_toml(cmd)}",
        f"args = [{', '.join(_toml(a) for a in args)}]",
        "",
        f"[mcp_servers.{SERVER_NAME}.env]",
        *(f"{k} = {_toml(v)}" for k, v in env.items()),
    ]
    return {
        "codex_cli": f"codex mcp add {SERVER_NAME} {env_flags} -- {shlex.join([cmd, *args])}",
        "codex_config": "\n".join(lines),
    }


def _toml(text: str) -> str:
    """``text`` as a TOML basic string, whose escapes are JSON's and one more."""
    return json.dumps(text, ensure_ascii=False).replace("\x7f", "\\u007F")


_SETUP_TEXT: dict[str, Callable[[str, list[str], dict[str, str]], dict[str, str]]] = {
    mcp_clients.CLAUDE.agent_type: _claude_text,
    mcp_clients.CHATGPT.agent_type: _codex_text,
}


def reset() -> None:
    """Tests: forget the context, the sessions, last seen and the call window."""
    global _page_context
    with _lock:
        _page_context = None
        _session_ids.clear()
        _last_seen.clear()
        _client_names.clear()
        _calls.clear()
