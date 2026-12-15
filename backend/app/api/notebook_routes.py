"""The diary (#616): the routes behind File ▸ Start diary session…, the
Recording pill (Pause, Resume), the diary panel (notes, Stop, Export to
Markdown), and the page's recorder, which sends an entry for each open,
save, run and error while a session is recorded.

The store is ``app.services.notebook``. Off on the shared hosted PsyNeuView.
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services import notebook

router = APIRouter()


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except notebook.DiaryError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
    except OSError as e:
        raise HTTPException(status_code=507, detail=f"Couldn't write the diary: {e}")


@router.get("/diary")
def diary_status():
    """Whether the diary can be used here, its folder, and the session being
    recorded (``active``, or ``null``)."""
    return notebook.status()


class StartRequest(BaseModel):
    title: str
    theme: Optional[str] = None


@router.post("/diary/start")
def diary_start(request: StartRequest):
    return _call(notebook.start, request.title, request.theme)


@router.post("/diary/pause")
def diary_pause():
    return _call(notebook.pause)


@router.post("/diary/resume")
def diary_resume():
    return _call(notebook.resume)


@router.post("/diary/stop")
def diary_stop():
    return _call(notebook.stop)


class EntryRequest(BaseModel):
    kind: str
    file_path: Optional[str] = None
    #: An error's message.
    message: Optional[str] = None
    line: Optional[int] = None
    during: Optional[str] = None
    #: A run's summary (the page's, capped again here).
    summary: Optional[dict[str, Any]] = None
    #: A note's text, and whether it was spoken (#617) and by which engine.
    text: Optional[str] = None
    #: "typed" (the default) or "spoken".
    source: Optional[str] = None
    #: The older way to say spoken; ``source`` wins.
    spoken: Optional[bool] = None
    engine: Optional[str] = None


@router.post("/diary/entries")
def diary_add_entry(request: EntryRequest):
    """Record one entry. Answers ``recorded: false`` while paused or with no
    session, so the page can send without asking first."""
    payload = request.model_dump(exclude_none=True)
    kind = payload.pop("kind")
    return _call(notebook.add_entry, kind, payload)


@router.get("/diary/sessions")
def diary_sessions():
    return {"sessions": notebook.list_sessions(), "folder": str(notebook.root_dir())}


@router.get("/diary/session")
def diary_session(id: str):
    return _call(notebook.read_session, id)


@router.get("/diary/export")
def diary_export(id: str):
    """The session as Markdown, for the page to download."""
    return _call(notebook.export_markdown, id)
