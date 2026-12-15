"""The diary (#616): the routes behind File ▸ Start diary session…, the
Recording pill (Pause, Resume), the diary panel (notes, Stop, Export to
Markdown), and the page's recorder, which sends an entry for each open,
save, run and error while a session is recorded.

A course session (#741) is started with ``course``; once stopped, its record is
reviewed, added to, and exported as a hand-in zip through
``/diary/review-note`` and ``/diary/handin``. No route here changes or removes
an entry, and none sends anything anywhere.

The store is ``app.services.notebook``, the hand-in
``app.services.course_handin``. Off on the shared hosted PsyNeuView.
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from app.services import course_handin, notebook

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


class CourseRequest(BaseModel):
    course: str
    assignment: str
    #: What is recorded; left out, the defaults (saves, runs, errors, notes).
    record: Optional[list[str]] = None


class StartRequest(BaseModel):
    #: A diary's title. A course session's is made from its two names.
    title: str = ""
    theme: Optional[str] = None
    course: Optional[CourseRequest] = None


@router.post("/diary/start")
def diary_start(request: StartRequest):
    course = request.course.model_dump() if request.course else None
    return _call(notebook.start, request.title, request.theme, course)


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


class ReviewNoteRequest(BaseModel):
    id: str
    text: str
    source: Optional[str] = None
    engine: Optional[str] = None


@router.post("/diary/review-note")
def diary_review_note(request: ReviewNoteRequest):
    """Add a note to a stopped course session, marked as added in review."""
    return _call(notebook.add_review_note, request.id, request.model_dump(exclude={"id"}, exclude_none=True))


@router.get("/diary/handin")
def diary_handin_preview(id: str):
    """The hand-in as it would be exported now: the zip's name and the full
    text of every file in it, with the digest an export has to name."""
    return _call(course_handin.preview, id)


class HandinRequest(BaseModel):
    id: str
    #: From the preview: only what the student was shown is exported.
    digest: str
    #: Where to save it, from the Mac app's save panel; left out, the answer
    #: is the zip itself, for the browser to download.
    destination: Optional[str] = None


@router.post("/diary/handin")
def diary_handin(request: HandinRequest):
    """Export the hand-in zip to the student's own disk. Nothing is sent."""
    if request.destination is not None:
        return _call(course_handin.save_to, request.id, request.digest, request.destination)
    name, data = _call(course_handin.export, request.id, request.digest)
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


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
