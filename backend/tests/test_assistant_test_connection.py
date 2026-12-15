"""Test connection (#368): one small request to the saved agent with the saved
key, answered in plain English, and the key never in the answer or the logs.

The HTTP call is mocked at the adapter's opener, so ``_post_json``'s own
error handling (redirects refused, statuses, network errors) is what runs.
"""

from __future__ import annotations

import io
import json
import logging
import urllib.error

import pytest
from app.main import app
from tests.assistant_page import page_client
from app.services.assistant import agents, keys
from fastapi.testclient import TestClient

SECRET = "sk-test-secret-never-shown-0123456789"
ROUTE = "/api/assistant/test-connection"


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("PSYNEUVIEW_DEPLOYMENT_MODE", raising=False)
    keys.use_store(keys.MemoryStore())
    yield page_client()
    keys.use_store(None)


@pytest.fixture
def opener(monkeypatch):
    """Replace the network: ``answer`` is a dict (a 200 with that JSON) or an
    exception to raise. Records every request sent."""
    state = {"answer": {"content": [{"type": "text", "text": "p"}]}, "requests": []}

    def fake_open(request, timeout=None):
        state["requests"].append({
            "url": request.full_url,
            "headers": {k.lower(): v for k, v in request.header_items()},
            "body": json.loads(request.data.decode("utf-8")),
            "timeout": timeout,
        })
        if isinstance(state["answer"], BaseException):
            raise state["answer"]
        return FakeResponse(json.dumps(state["answer"]).encode("utf-8"))

    monkeypatch.setattr(agents._opener, "open", fake_open)
    return state


def http_error(code: int, message: str = "") -> urllib.error.HTTPError:
    body = json.dumps({"error": {"message": message}}).encode("utf-8")
    return urllib.error.HTTPError("https://api.anthropic.com/v1/messages", code, "err", {}, io.BytesIO(body))


def choose(client, agent: dict, *, key: str | None = SECRET):
    # On: a test sends to the service only while the assistant is on (#369).
    r = client.put("/api/assistant/settings", json={"enabled": True, "agent": agent, "confirm_raise": True})
    assert r.status_code == 200, r.text
    if key:
        assert client.put("/api/assistant/key", json={"key": key}).status_code == 200


def check(client):
    r = client.post(ROUTE)
    assert r.status_code == 200, r.text
    assert SECRET not in r.text
    return r.json()


def test_success_sends_one_minimal_request(client, opener):
    choose(client, {"type": "anthropic", "model": "claude-test"})
    body = check(client)
    assert body["ok"] is True and body["agent"] == "anthropic" and body["model"] == "claude-test"
    assert isinstance(body["ms"], int)
    assert body["message"].startswith("Connected to Anthropic, model claude-test, in ") and body["message"].endswith(" ms")
    [sent] = opener["requests"]
    assert sent["url"] == "https://api.anthropic.com/v1/messages"
    assert sent["body"] == {"model": "claude-test", "max_tokens": 1, "messages": [{"role": "user", "content": "ping"}]}
    assert "tools" not in sent["body"]
    assert sent["headers"]["x-api-key"] == SECRET
    assert sent["timeout"] == agents.TEST_TIMEOUT_SECONDS


def test_sends_nothing_while_the_assistant_is_off(client, opener):
    """Turning the assistant on is the consent to sending (#369): while off,
    Test connection says so and makes no request, key and agent chosen or not."""
    assert client.put("/api/assistant/settings", json={"agent": {"type": "anthropic"}}).status_code == 200
    assert client.put("/api/assistant/key", json={"key": SECRET}).status_code == 200
    assert client.get("/api/assistant/settings").json()["enabled"] is False
    body = check(client)
    assert body["ok"] is False and body["reason"] == "off"
    assert body["message"] == "Turn the assistant on first; nothing is sent until you do."
    assert opener["requests"] == []
    # Turned on, the same click sends.
    choose(client, {"type": "anthropic"}, key=None)
    assert check(client)["ok"] is True and len(opener["requests"]) == 1


def test_openai_compatible(client, opener):
    choose(client, {"type": "openai_compatible", "base_url": "http://localhost:11434", "model": "llama"}, key=None)
    body = check(client)
    assert body["ok"] is True and body["message"].startswith("Connected to the server at http://localhost:11434, model llama")
    [sent] = opener["requests"]
    assert sent["url"] == "http://localhost:11434/v1/chat/completions"
    assert sent["body"]["max_tokens"] == 1 and "tools" not in sent["body"]
    assert "authorization" not in sent["headers"]


@pytest.mark.parametrize(
    "error, expected",
    [
        # The same plain words as a conversation (#586).
        (http_error(401, "invalid x-api-key"), "The service refused the API key (HTTP 401). It may be mistyped, expired or revoked"),
        (http_error(404, "model: nope"), "The service doesn't recognise the model nope (HTTP 404)"),
        (http_error(429, "rate limit"), "The service is limiting how often it can be used (HTTP 429). Wait a minute"),
        (http_error(503, "overloaded"), "The service is unavailable or overloaded right now (HTTP 503)"),
        (http_error(400, "Your credit balance is too low to access the Anthropic API."), "Your Anthropic account is out of credit."),
        (urllib.error.URLError("nodename nor servname provided"), "Couldn't reach the service at api.anthropic.com"),
        (TimeoutError("timed out"), "The service at api.anthropic.com didn't answer in time"),
    ],
)
def test_failures_in_plain_english(client, opener, caplog, error, expected):
    choose(client, {"type": "anthropic", "model": "nope"})
    opener["answer"] = error
    with caplog.at_level(logging.DEBUG):
        body = check(client)
    assert body["ok"] is False
    assert body["message"].startswith(expected), body["message"]
    assert SECRET not in caplog.text


def test_no_key_saved(client, opener):
    choose(client, {"type": "anthropic"}, key=None)
    body = check(client)
    assert body["ok"] is False and "No API key is saved" in body["message"]
    assert opener["requests"] == []


def test_no_agent_chosen(client, opener):
    choose(client, {"type": "none"})
    body = check(client)
    assert body == {"ok": False, "agent": "none", "model": "", "ms": None, "message": body["message"]}
    assert "No agent is chosen" in body["message"]
    assert opener["requests"] == []


def test_redirect_is_refused(client, opener):
    choose(client, {"type": "anthropic"})
    opener["answer"] = agents.AgentRedirected(302, "http://elsewhere.example/")
    body = check(client)
    assert body["ok"] is False and "redirect" in body["message"]


def test_other_sites_are_refused(client, opener):
    choose(client, {"type": "anthropic"})
    r = client.post(ROUTE, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    assert opener["requests"] == []


# ── OpenAI's own service, and servers like it (#745) ─────────────────────
#
# OpenAI's newer models refuse ``max_tokens``. These run over real HTTP
# against a stand-in on this machine, so nothing is sent to OpenAI.

#: OpenAI's words for it, as the API answers today.
NO_MAX_TOKENS = "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."


class StandIn:
    """An OpenAI-style server that refuses the parameters in ``refuses``
    (name to message), or answers everything with ``always``."""

    def __init__(self, refuses: dict[str, str] | None = None, always: tuple[int, dict] | None = None):
        import threading
        from http.server import BaseHTTPRequestHandler, HTTPServer

        self.seen: list[tuple[str, dict]] = []
        standin = self

        class Handler(BaseHTTPRequestHandler):
            def answer(self, status: int, body: dict) -> None:
                raw = json.dumps(body).encode("utf-8")
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self):
                standin.seen.append((self.path, {}))
                self.answer(200, {"data": [{"id": "a-model"}]}) if self.path == "/v1/models" else self.answer(404, {})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                standin.seen.append((self.path, body))
                if self.path != "/v1/chat/completions":
                    return self.answer(404, {"error": {"message": f"Invalid URL (POST {self.path})", "type": "invalid_request_error"}})
                if always:
                    return self.answer(*always)
                for name, words in (refuses or {}).items():
                    if name in body:
                        return self.answer(400, {"error": {"message": words, "type": "invalid_request_error", "param": name, "code": "unsupported_parameter"}})
                self.answer(200, {"choices": [{"message": {"role": "assistant", "content": "pong"}}]})

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def stand_in():
    made: list[StandIn] = []

    def make(**kwargs) -> StandIn:
        made.append(StandIn(**kwargs))
        return made[-1]

    yield make
    for s in made:
        s.close()


def limits_sent(s: StandIn) -> list[dict]:
    return [{k: v for k, v in body.items() if k.startswith("max_")} for _, body in s.seen]


def test_a_model_that_refuses_max_tokens_still_tests_as_connected(client, stand_in):
    service = stand_in(refuses={"max_tokens": NO_MAX_TOKENS})
    choose(client, {"type": "openai_compatible", "base_url": service.url, "model": "new-model"})
    body = check(client)
    assert body["ok"] is True and body["message"].startswith(f"Connected to the server at {service.url}, model new-model")
    assert limits_sent(service) == [{"max_tokens": 1}, {"max_completion_tokens": 16}]


def test_a_local_server_is_asked_once(client, stand_in):
    service = stand_in()
    choose(client, {"type": "openai_compatible", "base_url": service.url, "model": "llama"}, key=None)
    assert check(client)["ok"] is True
    assert limits_sent(service) == [{"max_tokens": 1}]


def test_a_server_that_takes_no_limit_is_asked_without_one(client, stand_in):
    """The last try is what a conversation sends: no limit at all."""
    service = stand_in(refuses={
        "max_tokens": NO_MAX_TOKENS,
        "max_completion_tokens": "Could not finish the message because max_tokens or model output limit was reached. Please try again with higher max_tokens.",
    })
    choose(client, {"type": "openai_compatible", "base_url": service.url, "model": "new-model"})
    assert check(client)["ok"] is True
    assert limits_sent(service) == [{"max_tokens": 1}, {"max_completion_tokens": 16}, {}]


@pytest.mark.parametrize("status,error,expected", [
    (401, {"message": f"Incorrect API key provided: {SECRET}", "type": "invalid_request_error", "code": "invalid_api_key"}, "refused the API key"),
    (404, {"message": "The model `nope` does not exist", "type": "invalid_request_error", "code": "model_not_found"}, "doesn't recognise the model nope"),
    (429, {"message": "You exceeded your current quota, please check your plan and billing details.", "type": "insufficient_quota", "code": "insufficient_quota"}, "no credit left"),
    (429, {"message": "Rate limit reached", "type": "requests", "code": "rate_limit_exceeded"}, "limiting how often"),
])
def test_other_refusals_are_not_tried_again(client, stand_in, status, error, expected):
    service = stand_in(always=(status, {"error": error}))
    choose(client, {"type": "openai_compatible", "base_url": service.url, "model": "nope"})
    body = check(client)
    assert body["ok"] is False and expected in body["message"], body
    assert "Anthropic" not in body["message"]
    assert len(service.seen) == 1


def test_one_wait_in_all_however_many_tries(client, opener, monkeypatch):
    """A slow service can't make the page wait once per try."""
    clock = [0.0]
    monkeypatch.setattr(agents.time, "monotonic", lambda: clock[0])
    sent = agents._opener.open

    def slow(request, timeout=None):
        sent(request, timeout=timeout)
        clock[0] += 9.0
        raise http_error(400, NO_MAX_TOKENS)

    monkeypatch.setattr(agents._opener, "open", slow)
    result = agents.test_connection({"type": "openai_compatible", "base_url": "http://localhost:1", "model": "m"}, key=None)
    assert result.ok is False
    assert [r["timeout"] for r in opener["requests"]] == [15, 6.0, 1.0]


@pytest.mark.parametrize("ending", ["", "/", "/v1", "/v1/"])
def test_the_address_may_end_in_v1(client, stand_in, ending):
    """OpenAI and Ollama give their address with /v1, and Settings' own
    example does; the conversation, the model list and the test all take it."""
    service = stand_in()
    settings = {"type": "openai_compatible", "base_url": service.url + ending, "model": "a-model"}
    choose(client, settings)
    assert check(client)["ok"] is True
    assert agents.list_models(settings, key=None).models == [{"id": "a-model", "display_name": "a-model"}]
    reply = agents.make_agent(settings, key=None).reply(system="s", history=[{"role": "user", "text": "hi"}], tools=[])
    assert reply.text == "pong"
    assert [p for p, _ in service.seen] == ["/v1/chat/completions", "/v1/models", "/v1/chat/completions"]


@pytest.mark.parametrize("kind,name,programs", [("claude_mcp", "Claude", "Claude Desktop or Claude Code"), ("chatgpt_mcp", "ChatGPT", "Codex")])
def test_a_subscription_says_whether_its_program_is_connected(client, opener, kind, name, programs):
    from app.services.assistant import mcp_link

    mcp_link.reset()
    choose(client, {"type": kind}, key=None)
    body = check(client)
    assert body["ok"] is False and body["message"].startswith(f"{name} isn't connected yet") and programs in body["message"]
    mcp_link.touch(kind)
    body = check(client)
    assert body["ok"] is True and body["message"].startswith(f"{name} is connected")
    assert opener["requests"] == []
    mcp_link.reset()
