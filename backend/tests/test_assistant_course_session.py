"""The AI assistant is off for as long as a course session is active (#741),
recording or paused: enforced in the backend, in the routes and again below
them, whatever the page or an MCP client does. A diary leaves it alone."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import notebook
from app.services.assistant import agents, keys, mcp_link
from app.services.assistant import session as sessions
from tests.assistant_page import page_client
from tests.test_assistant_backend import FakeAgent

client = TestClient(app)
CODE = "import psyneulink as pnl\n"


@pytest.fixture(autouse=True)
def stores(tmp_path, monkeypatch):
    monkeypatch.setenv(notebook.NOTEBOOK_DIR_ENV, str(tmp_path / "notebook"))
    return tmp_path


def start() -> None:
    r = client.post("/api/diary/start", json={"course": {"course": "NEU 502B", "assignment": "Stroop"}})
    assert r.status_code == 200, r.text


def stop() -> None:
    assert client.post("/api/diary/stop").status_code == 200


@pytest.fixture
def page(tmp_path, monkeypatch):
    monkeypatch.setenv("PSYNEUVIEW_ASSISTANT_LOG", str(tmp_path / "assistant-log.jsonl"))
    monkeypatch.delenv("PSYNEUVIEW_DEPLOYMENT_MODE", raising=False)
    keys.use_store(keys.MemoryStore())
    mcp_link.use_token_store(keys.MemoryStore())
    sessions.reset()
    mcp_link.reset()
    c = page_client(client=("127.0.0.1", 50000))
    assert c.put("/api/assistant/settings", json={"enabled": True, "agent": {"type": "anthropic"}, "confirm_raise": True}).status_code == 200
    yield c
    sessions.reset()
    mcp_link.reset()
    keys.use_store(None)
    mcp_link.use_token_store(None)


def blocked(r) -> bool:
    return r.status_code == 403 and r.json()["detail"]["reason"] == "course"


def test_the_assistant_is_off_for_the_whole_course_session(page, monkeypatch):
    agent = FakeAgent([("hello", [])])
    monkeypatch.setattr(agents, "make_agent", lambda settings, key: agent)
    sent = []
    monkeypatch.setattr(agents, "test_connection", lambda *a, **k: sent.append("test"))
    monkeypatch.setattr(agents, "list_models", lambda *a, **k: sent.append("models"))
    conversation = page.post("/api/assistant/sessions").json()["id"]
    before = sessions.get_session(conversation)
    proposal = before.add_proposal(kind="app_edit", summary="s", base_hash=None)

    def all_blocked():
        assert blocked(page.post("/api/assistant/sessions"))
        assert blocked(page.post(f"/api/assistant/sessions/{conversation}/messages", json={"text": "help"}))
        assert blocked(page.get(f"/api/assistant/sessions/{conversation}/events"))
        assert blocked(page.post(f"/api/assistant/proposals/{proposal['id']}/accept", json={}))
        assert blocked(page.put("/api/assistant/mcp/context", json={"context": {}}))
        for r in (page.post("/api/assistant/test-connection"), page.get("/api/assistant/models")):
            assert r.json()["ok"] is False and r.json()["reason"] == "course"
        # And below the routes, for a client that came some other way.
        with pytest.raises(RuntimeError, match="course session"):
            before.start_turn("help", {}, agent=agent, settings=page.get("/api/assistant/settings").json())
        ok, text = before.call_tool("read_open_model", {}, {"source": CODE})
        assert not ok and CODE not in text

    start()
    all_blocked()
    # A pause is not a way round it, nor is turning the assistant on again.
    client.post("/api/diary/pause")
    page.put("/api/assistant/settings", json={"enabled": True, "agent": {"type": "anthropic"}, "confirm_raise": True})
    all_blocked()
    client.post("/api/diary/resume")
    stop()
    assert agent.calls == [] and sent == []
    assert page.post("/api/assistant/sessions").status_code == 200


def test_claude_over_mcp_is_refused_too(page):
    page.put("/api/assistant/settings", json={"enabled": True, "agent": {"type": "claude_mcp"}, "confirm_raise": True})
    token = page.get("/api/assistant/mcp/setup").json()["token"]
    mcp = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000), headers={"Authorization": f"Bearer {token}"})
    assert mcp.post("/api/assistant/mcp-client/hello").status_code == 200
    start()
    assert blocked(mcp.post("/api/assistant/mcp-client/hello"))
    assert blocked(mcp.get("/api/assistant/mcp-client/tools"))
    assert blocked(mcp.post("/api/assistant/mcp-client/tools/read_open_model", json={"arguments": {}}))
    status = page.get("/api/assistant/mcp/status").json()
    assert status["active"] is False and status["session_id"] is None


def test_a_turn_under_way_ends_when_a_course_session_starts(page, monkeypatch):
    agent = FakeAgent([("a late answer", [("read_open_model", {})])])
    agent.release.clear()
    monkeypatch.setattr(agents, "make_agent", lambda settings, key: agent)
    conversation = page.post("/api/assistant/sessions").json()["id"]
    assert page.post(f"/api/assistant/sessions/{conversation}/messages", json={"text": "hi"}).status_code == 200
    start()
    turn = sessions.get_session(conversation)
    assert turn.running is False
    agent.release.set()
    turn._thread.join(5)
    assert [e["type"] for e in turn.events_after(0)["events"]] == ["done"]


def test_a_diary_leaves_the_assistant_alone(page):
    client.post("/api/diary/start", json={"title": "mine"})
    assert page.post("/api/assistant/sessions").status_code == 200


def test_the_assistant_stays_off_when_the_active_session_cannot_be_read(page, stores):
    (stores / "notebook").mkdir()
    (stores / "notebook" / "active.json").write_text("{cut sho")
    assert blocked(page.post("/api/assistant/sessions"))
    # The way out it names works.
    client.post("/api/diary/start", json={"title": "mine"})
    stop()
    assert page.post("/api/assistant/sessions").status_code == 200
