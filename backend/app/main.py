"""PsyNeuView backend server."""

from app.services import real_home_guard

# An e2e run refuses writes under the developer's real home (#738); nothing
# happens unless the harness set PSYNEUVIEW_TEST_FORBIDDEN_WRITES.
real_home_guard.install()

from app.services.env_names import env
import logging
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.api.assistant_review_routes import router as assistant_review_router
from app.api.assistant_mcp_routes import client_router as assistant_mcp_client_router
from app.api.assistant_mcp_routes import page_router as assistant_mcp_page_router
from app.api.assistant_routes import router as assistant_router
from app.api.checkpoint_routes import router as checkpoint_router
from app.api.notebook_routes import router as notebook_router
from app.api.routes import router
from app.api.ws import handle_websocket
from app.frontend_files import FrontendFiles
from app.request_guard import RequestGuard
from app.services import (
    activity_log,
    edit_lock,
    github_auth,
    managed_layouts,
    open_limits,
    pnl_source_guard,
    pnl_updates,
    running_from,
    startup_phases,
    working_copies,
)
from app.services.assistant import import_guard, mcp_link, page_secret, review as assistant_review
from app.services import experimental, server_log
from app.services.open_limits import OpenStopped
from app.services.sandbox import _get_warm_worker

# The assistant's page secret (#381), read now, before any worker starts:
# the variables that carry it leave the environment the workers inherit.
page_secret.load()


def _configure_app_logging() -> None:
    """Make the app's own loggers actually reach the console (#864).

    uvicorn configures only its ``uvicorn.*`` loggers, so every
    ``logging.getLogger(__name__)`` call under the ``app.*`` namespace — the
    per-load ``[perf]`` timing lines, the ``Warm worker timed out … restarting``
    warnings — was silently dropped. That left slow/wedged loads with zero
    persistent evidence. Attach one handler to the ``app`` parent logger so all
    children propagate to it; keep it idempotent so ``--reload`` re-imports and
    tests don't stack duplicate handlers.

    Level is INFO by default (``[perf]`` lines are INFO); override with
    ``PSYNEUVIEW_LOG_LEVEL`` (e.g. ``WARNING`` to quiet, ``DEBUG`` to trace).
    """
    app_logger = logging.getLogger("app")
    if not any(getattr(h, "_psyneuview", False) for h in app_logger.handlers):
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s:     %(name)s: %(message)s"))
        handler._psyneuview = True  # type: ignore[attr-defined]
        app_logger.addHandler(handler)
    app_logger.setLevel(env("LOG_LEVEL", "INFO").upper())
    # Don't also bubble to the root logger (would double-print under some
    # uvicorn configs); this handler is the single sink for app.* logs.
    app_logger.propagate = False


_configure_app_logging()
# The browser's View server log (#729): the app's own lines, cleaned, in memory.
server_log.install()

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start the warm PsyNeuLink worker eagerly so the first request is fast.

    Each step reports itself as a ``PNV-START`` line on stdout, so the Mac
    app's starting window can show real steps with times instead of one
    spinner (PsyNeuView-MacApp#232; ``app/services/startup_phases.py``).
    """
    _announce_what_is_running()
    # This launch's page activity log starts fresh; the last launch's is
    # kept as the previous one, for a report made after a restart (#177).
    activity_log.start_launch()
    with startup_phases.phase("migrate"):
        # Before anything can open a working copy: carry edited Reference
        # Models (and other working copies) over from where older versions
        # kept them — the install's own backend/ folder, which an app update
        # replaces (#1319).
        working_copies.migrate_legacy_working_copies()
        # Then into a folder per source, so two models that share a file name
        # never share a working copy (#422).
        working_copies.separate_by_source()
        # And the layouts and labels written for read-only PsyNeuLink files:
        # out of site-packages and the old managed-copy artifacts tree, into
        # ~/.psyneuview/layouts, where a reinstall can't lose them (#1321).
        managed_layouts.migrate_legacy_layouts()
        # And a psyneulink/ folder an uninstall left in site-packages because
        # one of those layouts was still in it: it hides an editable install
        # from the model runner, so every model fails to load (#1396). Before
        # the runner starts, so an environment already broken this way heals.
        managed_layouts.clear_leftover_packages_here()

    # Before the runner is used (#1304): install a PsyNeuLink update that the
    # last session found and marked ready, pull the checkouts that asked for
    # it, then keep checking every few hours. Off in the e2e harness.
    with startup_phases.phase("pnl-update") as update_phase:
        outcome = pnl_updates.run_at_start()
        pulled = outcome.get("pulled") or 0
        if outcome.get("install") == "failed":
            update_phase.fail(outcome.get("detail"))
        elif outcome.get("install") == "installed":
            update_phase.end(outcome.get("detail"))
        elif pulled:
            # Nothing installed, but the checkouts that asked were pulled:
            # time was spent, so this is an end, not a skip.
            update_phase.end(f"{outcome.get('detail')}; pulled {pulled} checkout(s)")
        else:
            update_phase.skip(outcome.get("detail") or "nothing ready")

    if experimental.started_on():
        # The guard modules checked against the hashes shipped with them,
        # and kept as this server's baseline (#560), before any worker loads them.
        from app.services.assistant import guard_integrity
        guard_integrity.at_start()
    logger.info("Pre-warming PsyNeuLink worker...")
    _prewarm_model_runner()
    # Resolve GitHub auth in the background: the first get_auth() call shells
    # out to `gh auth token` and probes api.github.com (seconds, worst case),
    # which otherwise lands on the first Settings-dialog open (#563).
    threading.Thread(target=github_auth.get_auth, name="github-auth-warm", daemon=True).start()
    # With the experimental assistant on, the safe path's fresh workers are
    # started ahead too (#518), after the warm worker, in the background.
    if experimental.started_on():
        from app.services.sandbox import prewarm_safe_path
        threading.Thread(target=prewarm_safe_path, name="safe-path-warm", daemon=True).start()
    # From here uvicorn answers /health: the whole start, from process launch.
    startup_phases.ready()
    # Where the MCP command finds this backend, whatever port it is on (#201),
    # only while the assistant is on with Claude over MCP chosen (#557).
    if experimental.started_on():
        mcp_link.claim_at_start()
    # The one-time link a browser opens to hold the assistant's page secret
    # (#381). Not printed when the Mac app passed it: the app injects it.
    _announce_page_link()
    yield
    if experimental.started_on():
        mcp_link.release()
    pnl_updates.stop()
    # #681: no model worker outlives the server.
    from app.services.sandbox import shutdown_workers
    shutdown_workers()


def _announce_what_is_running() -> None:
    """One plain line first (#1356): "PsyNeuView 0.5.15 running from your
    checkout at ~/… (devel, abc1234)". Not a ``PNV-START`` line, so the Mac
    app's parser passes over it; it is for whoever reads the log. Also notes
    the commit the server started from, so About can tell when a checkout
    has moved on since. Never fails the start."""
    try:
        running_from.note_start()
        print(running_from.summary_line(running_from.describe()), flush=True)
    except Exception:  # noqa: BLE001 — a report must never stop the start
        logger.exception("Couldn't say what is running")


def _announce_page_link() -> None:
    try:
        line = page_secret.announce(mcp_link.startup_port())
        if line:
            print(line, flush=True)
    except Exception:  # noqa: BLE001 — a report must never stop the start
        logger.exception("Couldn't print the page link")


def _prewarm_model_runner() -> None:
    """Start the warm worker, reported as two phases (PsyNeuView-MacApp#232).

    ``import-psyneulink`` runs from spawning the worker until the child's
    ready signal, which it prints right after ``import psyneulink`` — so the
    parent reports the import the moment the child says it is done, with the
    interpreter's own start (well under a second) inside it. ``warm-worker``
    is whatever remains of the warm-up after that signal; today that is next
    to nothing, since the runner is ready as soon as PsyNeuLink is imported,
    and it is reported so later warm-up work has a step of its own.
    """
    importing = startup_phases.Phase("import-psyneulink")
    warming = startup_phases.Phase("warm-worker")
    importing.begin()

    def on_ready(ok: bool, elapsed: float) -> None:
        if ok:
            importing.end()
        else:
            importing.fail("the model runner did not start")
        warming.begin()

    _get_warm_worker(on_ready=on_ready)
    if not importing.finished:
        # Not the first start of the worker in this process (a test harness,
        # or a reload): nothing was imported now.
        importing.skip("model runner already running")
    warming.begin()
    warming.end()


app = FastAPI(title="PsyNeuView", version=__version__, lifespan=lifespan)


def _review_409(path: str, message: str, reason: str) -> JSONResponse:
    # A refusal to run code nobody approved is one of the decisions the
    # assistant's log keeps (#179, B5).
    from app.services.assistant import log as _assistant_log
    _assistant_log.decision(action="run_refused_unreviewed", allowed=False, args={"path": path, "reason": reason},
                            summary="Refused to run assistant-written code that isn't approved", approved_by="")
    return JSONResponse(status_code=409, content={
        "detail": message, "reason": reason, "path": path,
        # The page asks /status for the content and its hash, shows it, and
        # approves exactly that hash.
        "approve": {"method": "POST", "url": "/api/assistant/review/approve",
                    "body": {"path": path, "content_hash": "<sha256 of the content shown>"},
                    "status": {"method": "POST", "url": "/api/assistant/review/status", "body": {"path": path}}},
    })


class _UnreviewedImportAs409:
    """The import guard's own refusal, wherever it surfaces in a route (#187).

    ``UnreviewedImport`` is deliberately not an ``Exception``, so a model
    can't catch it, and so the app's exception handlers don't see it either.
    The in-process loaders turn it into ``UnreviewedAssistantCode`` (the
    usual 409); if that step was skipped or replaced, the refusal still
    stands, and this answers it as the same 409 instead of a failed request.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def sending(message):
            nonlocal started
            if message.get("type") == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, sending)
        except import_guard.UnreviewedImport as exc:
            if started:
                raise
            reason = assistant_review.REASON_UNREADABLE if exc.state_unreadable else assistant_review.REASON
            await _review_409(exc.path, str(exc), reason)(scope, receive, send)


# First added, so innermost: right around the routes, where the guard's
# refusal comes from.
app.add_middleware(_UnreviewedImportAs409)

# Allow frontend dev servers on any port (SLOT-based multi-branch testing)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://localhost:\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Added last, so it runs first: before CORS answers anything.
app.add_middleware(RequestGuard)

@app.middleware("http")
async def _fresh_builds_header(request, call_next):
    """``X-PsyNeuView-Fresh: 1`` asks the model worker for fresh builds (#473)."""
    if request.headers.get("x-psyneuview-fresh") == "1":
        from app.services.sandbox import fresh_builds

        fresh_builds.set(True)
    return await call_next(request)


app.include_router(router, prefix="/api")
# Checkpoints (#722): File ▸ Versions…, Save a version…, recovery on open.
app.include_router(checkpoint_router, prefix="/api")
# The diary (#616): File ▸ Start diary session…, the Recording pill, export.
app.include_router(notebook_router, prefix="/api")


async def _assistant_is_live() -> None:
    """Every assistant route, first: 404 once the experimental feature has
    been turned off, before the restart that unregisters them (#179, #200)."""
    if not experimental.live():
        raise HTTPException(status_code=404, detail="Not Found")


# The AI assistant is an experimental developer feature, off by default
# (#179, #200): with it off, none of its routes exist.
if experimental.started_on():
    _live = [Depends(_assistant_is_live)]
    app.include_router(assistant_router, prefix="/api", dependencies=_live)
    # Claude over MCP (#201): the page's routes (same site) and the MCP command's (token checked).
    app.include_router(assistant_mcp_page_router, prefix="/api", dependencies=_live)
    app.include_router(assistant_mcp_client_router, prefix="/api", dependencies=_live)
    app.include_router(assistant_review_router, prefix="/api", dependencies=_live)


@app.exception_handler(pnl_source_guard.PsyNeuLinkFileIsProtected)
async def _pnl_file_is_protected(request, exc: pnl_source_guard.PsyNeuLinkFileIsProtected):
    """A write refused because the file belongs to the active PsyNeuLink (#1225).
    409 with a reason the frontend recognises, from wherever the write began."""
    # ``detail`` is the readable message, since that's what most callers show;
    # the rest lets the editor tell this apart from a changed-on-disk conflict.
    return JSONResponse(status_code=409, content={
        "detail": exc.ownership["message"], "reason": "psyneulink_source_protected",
        "path": exc.path, "kind": exc.ownership["kind"], "root": exc.ownership["root"],
    })

from app.services import os_sandbox as _os_sandbox  # noqa: E402
from app.services import run_limits as _run_limits  # noqa: E402


@app.exception_handler(_os_sandbox.SandboxRefused)
async def _sandbox_refused(request, exc: _os_sandbox.SandboxRefused):
    """A run that must be sandboxed and can't be (#311): refused, never run
    unsandboxed, with the reason."""
    return JSONResponse(status_code=409, content={"detail": str(exc), "reason": "sandbox_required"})


@app.exception_handler(_run_limits.RunStopped)
async def _run_stopped(request, exc: _run_limits.RunStopped):
    """A model run stopped by its memory, processor-time or process limit
    (#179, B3): 422 with the plain-English reason, not a crash."""
    return JSONResponse(status_code=422, content={"detail": str(exc), "reason": "run_limit", "limit": exc.reason})


from app.services import worker_crashes as _worker_crashes  # noqa: E402


@app.exception_handler(_worker_crashes.EngineCrashed)
async def _engine_crashed(request, exc: _worker_crashes.EngineCrashed):
    """A model worker that crashed (#684): the plain message, with the
    record; the worker has already been restarted."""
    return JSONResponse(status_code=500, content={"detail": str(exc), "reason": "engine_crash", "crash": exc.crash})


@app.exception_handler(edit_lock.ModelIsViewOnly)
async def _model_is_view_only(request, exc: edit_lock.ModelIsViewOnly):
    """A generated write refused because the model is locked (#1116, #1309).

    The structural-change route checks the lock itself and answers 409; every
    other generated write (a parameter edit from the inspector, a rename, a
    port change) only met the lock inside the writer, and the exception came
    out as a 500 with no message. Same answer for all of them, from wherever
    the write began.
    """
    return JSONResponse(status_code=409, content={
        # #1346: the model's own rules each have a reason — "model_view_only"
        # (the lock), "model_protected" and "model_protected_permanently" (the
        # protection line in the file) — all subclasses of ModelIsViewOnly.
        "detail": str(exc), "reason": exc.reason, "path": exc.model_path,
    })

from app.services.introspector import ModelBuildFailed  # noqa: E402


@app.exception_handler(ModelBuildFailed)
async def _model_build_failed(request, exc: ModelBuildFailed):
    """The worker couldn't build the model at all: the message, and the id of
    its full traceback for "Show details" (#633), not a bare 500."""
    return JSONResponse(status_code=500, content={
        "detail": str(exc), "reason": "model_build_failed", "errorId": exc.error_id,
    }, headers={"X-PsyNeuView-Error-Id": exc.error_id} if exc.error_id else None)


@app.exception_handler(OpenStopped)
async def _open_stopped(request, exc: OpenStopped):
    """An open stopped before the model was built (#509): by the person's
    Cancel (409, reason ``open_cancelled``) or by the time limit (422, reason
    ``open_time_limit``, with the message naming the limit and how to raise
    it). From whichever open route was building it."""
    cancelled = exc.reason == open_limits.CANCELLED
    return JSONResponse(status_code=409 if cancelled else 422, content={
        "detail": str(exc), "reason": "open_cancelled" if cancelled else "open_time_limit",
    })

@app.exception_handler(assistant_review.UnreviewedAssistantCode)
async def _assistant_code_unreviewed(request, exc: assistant_review.UnreviewedAssistantCode):
    """A route refused to execute assistant-written content the user hasn't
    approved (#179). 409 with a reason the page recognises, and the route that
    approves it, from wherever the execution began: open, reload, run, learn,
    show_graph, export, import."""
    return _review_409(exc.path, str(exc), exc.reason)

@app.exception_handler(Exception)
async def _unhandled_error(request, exc: Exception):
    """Any other failure, as JSON the page can read (#1396).

    Without this an unhandled exception reached the page as plain-text
    "Internal Server Error", the page's ``resp.json()`` threw, and the user
    saw the parser's message ("The string did not match the expected
    pattern") instead of the cause — e.g. the model runner's "module
    'psyneulink' has no attribute 'Composition'". Starlette still re-raises
    after sending this, so the traceback is logged as before.
    """
    return JSONResponse(status_code=500, content={
        "detail": str(exc) or type(exc).__name__, "reason": "server_error",
    })


# Test-only endpoints (E2E harness — #147). Gated by an env var so they
# never ship in production builds.
if env("TEST_MODE") == "1":
    from app.api.test_routes import router as test_router
    app.include_router(test_router, prefix="/api")
    logger.warning("PSYNEUVIEW_TEST_MODE=1 — /api/test/reset is exposed")


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    try:
        await handle_websocket(websocket)
    except WebSocketDisconnect:
        pass


@app.get("/health")
async def health():
    return {"status": "ok"}


# Serve the production frontend build if it exists. In dev, the Vite dev server
# proxies /api and /ws to this backend, so this mount is inert. In production
# (after `npm run build`) this fields all non-API requests for the SPA shell.
_frontend_dist = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _frontend_dist.is_dir():
    app.mount("/", FrontendFiles(directory=str(_frontend_dist), html=True), name="frontend")
