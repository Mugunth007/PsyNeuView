"""The assistant's errors in plain words (#586).

With no key the agent isn't called at all, and the page is told why and
where to add one. Every other failure from the service (a refused key, the
rate limit, the service down or slow, an unknown model, anything else) is
said in plain words with what to do. The key never appears in a message, an
event or the log.

A fake agent server on loopback plays the service; nothing real is called.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from tests.assistant_page import page_client
from app.services.assistant import agents, keys
from app.services.assistant import session as sessions

SECRET = "sk-test-secret-never-shown-0123456789"
HISTORY = [{"role": "user", "text": "hi"}]


class FakeService:
    """Answers every POST with ``status``, ``body`` and ``headers``; records requests."""

    def __init__(self):
        self.status = 200
        self.body: dict = {"content": [{"type": "text", "text": "hello"}], "stop_reason": "end_turn"}
        self.headers: dict = {}
        self.requests = 0
        service = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers.get("content-length", 0)))
                service.requests += 1
                payload = json.dumps(service.body).encode()
                self.send_response(service.status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(payload)))
                for k, v in service.headers.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_port}"

    def answer(self, status: int, message: str = "", headers: dict | None = None):
        self.status = status
        self.body = {"type": "error", "error": {"type": "x", "message": message}}
        self.headers = headers or {}

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def service():
    s = FakeService()
    yield s
    s.close()


def anthropic(service: FakeService, model: str = "claude-test") -> agents.AnthropicAgent:
    return agents.AnthropicAgent(model=model, key=SECRET, base_url=service.url)


def fails(agent) -> agents.AgentError:
    with pytest.raises(agents.AgentError) as e:
        agent.reply(system="s", history=HISTORY, tools=[])
    assert SECRET not in str(e.value) and SECRET not in (e.value.detail or "")
    return e.value


# ── each kind of failure, from the adapter ───────────────────────────────


def test_no_key_is_refused_before_anything_is_sent():
    with pytest.raises(agents.AgentError) as e:
        agents.make_agent({"type": "anthropic"}, key=None)
    assert e.value.reason == agents.REASON_NO_KEY
    assert str(e.value) == "No API key is set for the assistant. Add one in Settings ▸ AI assistant, or connect your Claude or ChatGPT subscription instead."


@pytest.mark.parametrize("status", [401, 403])
def test_a_refused_key(service, status):
    service.answer(status, "invalid x-api-key")
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_KEY_REFUSED
    assert str(e) == (
        f"The service refused the API key (HTTP {status}). It may be mistyped, expired or revoked: "
        "check it in Settings ▸ AI assistant."
    )


def test_a_server_that_needs_a_key_when_none_is_set(service):
    service.answer(401, "missing key")
    e = fails(agents.OpenAICompatibleAgent(model="m", key=None, base_url=service.url))
    assert e.reason == agents.REASON_NO_KEY
    assert "needs an API key (HTTP 401)" in str(e) and "Settings ▸ AI assistant" in str(e)


def test_the_rate_limit_says_when_to_try_again(service):
    service.answer(429, "rate_limit_error", headers={"retry-after": "20"})
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_RATE_LIMITED and e.retry_after == 20
    assert str(e) == "The service is limiting how often it can be used (HTTP 429). Try again in 20 seconds."


def test_the_rate_limit_with_a_long_wait_or_none_given(service):
    service.answer(429, "slow down", headers={"retry-after": "300"})
    assert str(fails(anthropic(service))).endswith("Try again in about 5 minutes.")
    service.answer(429, "slow down")
    e = fails(anthropic(service))
    assert e.retry_after is None and str(e).endswith("Wait a minute, then try again.")


def test_the_rate_limit_with_a_date(service):
    from email.utils import formatdate

    service.answer(429, "slow down", headers={"retry-after": formatdate(time.time() + 45, usegmt=True)})
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_RATE_LIMITED and 30 <= (e.retry_after or 0) <= 46


@pytest.mark.parametrize("status", [500, 502, 503, 529])
def test_the_service_unavailable(service, status):
    service.answer(status, "overloaded")
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_UNAVAILABLE
    assert str(e) == f"The service is unavailable or overloaded right now (HTTP {status}). Try again in a little while."


def test_the_service_unreachable():
    e = fails(agents.AnthropicAgent(model="m", key=SECRET, base_url="http://127.0.0.1:9"))
    assert e.reason == agents.REASON_UNAVAILABLE
    assert str(e).startswith("Couldn't reach the service at 127.0.0.1. Check the network")


def test_the_service_timed_out(service, monkeypatch):
    def slow(request, timeout=None):
        raise urllib.error.URLError(TimeoutError("timed out"))

    monkeypatch.setattr(agents._opener, "open", slow)
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_UNAVAILABLE and e.timed_out
    assert "didn't answer in time" in str(e)


@pytest.mark.parametrize("status,message", [(404, "model: claude-nope"), (400, "model: claude-nope is not a valid model")])
def test_a_model_not_found(service, status, message):
    service.answer(status, message)
    e = fails(anthropic(service, model="claude-nope"))
    assert e.reason == agents.REASON_MODEL_NOT_FOUND
    assert str(e) == f"The service doesn't recognise the model claude-nope (HTTP {status}). Choose another in Settings ▸ AI assistant."


def test_an_unrecognised_error_gives_the_status_and_the_services_words_briefly(service):
    service.answer(418, "I am a teapot. " * 40)
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_OTHER
    text = str(e)
    assert text.startswith("The service answered with an error (HTTP 418): I am a teapot.")
    assert len(text) < 300 and text.endswith("…")


OUT_OF_CREDIT = (
    "Your Anthropic account is out of credit. Add credit in the Anthropic console, "
    "or connect Claude through your subscription instead."
)


def test_out_of_credit_from_the_services_text(service):
    service.answer(400, "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing.")
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_OUT_OF_CREDIT and str(e) == OUT_OF_CREDIT


def test_out_of_credit_from_the_services_error_type(service):
    service.status = 400
    service.body = {"type": "error", "error": {"type": "billing_error", "message": "billing problem"}}
    e = fails(anthropic(service))
    assert e.reason == agents.REASON_OUT_OF_CREDIT and e.error_type == "billing_error"
    assert str(e) == OUT_OF_CREDIT


def test_a_400_about_something_else_is_not_out_of_credit(service):
    service.answer(400, "messages: field required")
    assert fails(anthropic(service)).reason == agents.REASON_OTHER


def test_test_connection_uses_the_same_words(service):
    """Test connection (#368) says what a conversation would (#586)."""
    settings = {"type": "anthropic", "model": "claude-test", "base_url": service.url}
    service.answer(401, "invalid x-api-key")
    result = agents.test_connection(settings, key=SECRET)
    assert not result.ok and result.message == str(fails(anthropic(service)))
    service.answer(400, "Your credit balance is too low to access the Anthropic API.")
    assert agents.test_connection(settings, key=SECRET).message == OUT_OF_CREDIT
    service.answer(429, "slow down", headers={"retry-after": "20"})
    assert agents.test_connection(settings, key=SECRET).message.endswith("Try again in 20 seconds.")


def test_the_key_echoed_by_the_service_is_not_shown(service):
    service.answer(400, f"bad request with key {SECRET}")
    e = fails(anthropic(service))
    assert "[the key]" in str(e)
    service.answer(401, f"Incorrect API key provided: {SECRET}")
    e = fails(agents.OpenAICompatibleAgent(model="m", key=SECRET, base_url=service.url))
    assert e.reason == agents.REASON_KEY_REFUSED


# ── through the routes ───────────────────────────────────────────────────


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PSYNEUVIEW_ASSISTANT_LOG", str(tmp_path / "assistant-log.jsonl"))
    monkeypatch.delenv("PSYNEUVIEW_DEPLOYMENT_MODE", raising=False)
    keys.use_store(keys.MemoryStore())
    sessions.reset()
    yield page_client()
    sessions.reset()
    keys.use_store(None)


def choose_anthropic(client, service: FakeService):
    r = client.put("/api/assistant/settings", json={
        "enabled": True, "agent": {"type": "anthropic", "model": "claude-test", "base_url": service.url}, "confirm_raise": True,
    })
    assert r.status_code == 200, r.text


def wait_done(client, sid, seconds=5):
    deadline = time.time() + seconds
    while time.time() < deadline:
        r = client.get(f"/api/assistant/sessions/{sid}/events?after=0").json()
        if not r["running"] and any(e["type"] == "done" for e in r["events"]):
            return r["events"]
        time.sleep(0.02)
    raise AssertionError("turn never finished")


def test_no_key_route_says_why_and_sends_nothing(client, service):
    choose_anthropic(client, service)
    sid = client.post("/api/assistant/sessions").json()["id"]
    r = client.post(f"/api/assistant/sessions/{sid}/messages", json={"text": "hi"})
    assert r.status_code == 400
    assert r.json()["detail"] == {"reason": "no_key", "message": agents.NO_KEY_MESSAGE}
    assert service.requests == 0


def test_no_agent_chosen_route_says_where_to_choose_one(client):
    r = client.put("/api/assistant/settings", json={"enabled": True, "confirm_raise": True})
    assert r.status_code == 200, r.text
    sid = client.post("/api/assistant/sessions").json()["id"]
    r = client.post(f"/api/assistant/sessions/{sid}/messages", json={"text": "hi"})
    assert r.status_code == 400
    detail = r.json()["detail"]
    assert detail["reason"] == "not_set_up" and "Settings ▸ AI assistant" in detail["message"]


def test_a_service_error_mid_turn_is_a_plain_event_and_the_key_is_not_logged(client, service, caplog):
    choose_anthropic(client, service)
    assert client.put("/api/assistant/key", json={"key": SECRET}).status_code == 200
    service.answer(401, f"invalid x-api-key {SECRET}")
    caplog.set_level(logging.DEBUG)
    sid = client.post("/api/assistant/sessions").json()["id"]
    r = client.post(f"/api/assistant/sessions/{sid}/messages", json={"text": "hi"})
    assert r.status_code == 200, r.text
    events = wait_done(client, sid)
    error = next(e for e in events if e["type"] == "error")
    assert error["reason"] == "key_refused"
    assert error["message"].startswith("The service refused the API key (HTTP 401).")
    assert service.requests == 1
    everything = json.dumps(events) + caplog.text
    assert SECRET not in everything
    log = client.get("/api/assistant/log").text
    assert SECRET not in log
