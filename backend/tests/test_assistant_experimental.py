"""The AI assistant as an experimental developer feature, off by default (#179, #200).

Off means absent: no assistant or MCP route is registered (each answers 404),
no MCP link file is written, the assistant reads as off whatever the file
says, model runs get no run limits and keep every variable but a secret.
On, the routes exist, and turning it off closes them at once.

The suite runs in one state per run (``PSYNEUVIEW_ASSISTANT_EXPERIMENTAL``,
see conftest.py); the tests for the other state skip.
"""

from __future__ import annotations

import json
import re

import pytest
from fastapi.testclient import TestClient

from app.api.assistant_mcp_routes import client_router, page_router
from app.api.assistant_review_routes import router as review_router
from app.api.assistant_routes import router as assistant_router
from app.services import experimental, model_env, run_limits
from tests.assistant_page import page_headers

ON = experimental.started_on()
off_only = pytest.mark.skipif(ON, reason="this run has the assistant on")
on_only = pytest.mark.skipif(not ON, reason="this run has the assistant off")


def _assistant_routes():
    """Every assistant and MCP route #186 defines: (method, path) with any
    path parameter filled in."""
    out = []
    for router in (assistant_router, page_router, client_router, review_router):
        for route in router.routes:
            path = "/api" + re.sub(r"\{[^}]+\}", "x", route.path)
            for method in sorted(route.methods or ()):
                out.append((method, path))
    assert len(out) > 20, out  # the whole surface, not an empty list
    return out


ROUTES = _assistant_routes()


@pytest.fixture
def state(monkeypatch):
    """The feature's state, free to change in this test and put back after."""
    saved = (experimental._at_start, experimental._wanted_now)
    monkeypatch.delenv(experimental.ENV, raising=False)
    yield
    experimental._reset_for_tests(*saved)


def _client():
    from app.main import app
    return TestClient(app, base_url="http://127.0.0.1")


# ── off: absent ───────────────────────────────────────────────────────────


@off_only
@pytest.mark.parametrize("method,path", ROUTES)
def test_off_every_assistant_route_is_404(method, path):
    """Answered exactly as a path that never existed: 404, or 405 for a
    method other than GET once the built page is served (its catch-all
    answers GET only)."""
    client = _client()
    resp = client.request(method, path, headers=page_headers(), json={})
    never = client.request(method, "/api/no-such-route-ever", headers=page_headers(), json={})
    assert resp.status_code in (404, 405), (method, path, resp.status_code, resp.text[:200])
    assert resp.status_code == never.status_code, (method, path, resp.status_code, never.status_code)
    if method == "GET":
        assert resp.status_code == 404


@off_only
def test_off_no_assistant_route_is_registered():
    paths = _client().get("/openapi.json").json()["paths"]
    assert not [p for p in paths if p.startswith("/api/assistant")], sorted(paths)


@off_only
@pytest.mark.parametrize("choice", ["claude_mcp", "chatgpt_mcp"])
def test_off_the_start_writes_no_mcp_link(tmp_path, monkeypatch, choice):
    from app.services.assistant import mcp_discovery

    link = tmp_path / "mcp-backend.json"
    monkeypatch.setenv(mcp_discovery.DISCOVERY_ENV, str(link))
    # A file that says a subscription over MCP is chosen and the assistant on.
    from app.services.app_config import app_config_path
    app_config_path().write_text(json.dumps({"assistant": {"enabled": True, "agent": {"type": choice}}}))
    from app.main import app
    with TestClient(app, base_url="http://127.0.0.1"):
        assert not link.exists()
    assert not link.exists()


@off_only
def test_off_the_assistant_reads_as_off_whatever_the_file_says():
    from app.services.app_config import app_config_path
    from app.services.assistant import settings as assistant_settings
    from app.services import os_sandbox

    app_config_path().write_text(json.dumps({"assistant": {"enabled": True}}))
    assert assistant_settings.get_settings()["enabled"] is False
    want, why = os_sandbox.wanted()
    assert want is False or "PSYNEUVIEW_OS_SANDBOX" in why


@off_only
def test_off_runs_get_no_limits():
    assert run_limits.payload(True) == {}
    assert run_limits.payload(False) == {}
    watch = run_limits.Watch(lambda: 1, lambda pid: None)
    assert not hasattr(watch, "_thread")
    assert watch.stop() is None
    # A model's own MemoryError stays the model's own error.
    result = {"error": "MemoryError: out of memory"}
    assert run_limits.explain(result) is result


@off_only
def test_off_model_runs_keep_everything_but_secrets():
    env = {"HTTPS_PROXY": "http://proxy:3128", "PYTORCH_ENABLE_MPS_FALLBACK": "1", "SSL_CERT_FILE": "/c.pem",
           "GITHUB_TOKEN": "ghp_x", "ANTHROPIC_API_KEY": "sk-x", "PSYNEUVIEW_PAGE_SECRET": "s", "MY_PASSWORD": "p"}
    got = model_env.model_env(env)
    assert got == {"HTTPS_PROXY": "http://proxy:3128", "PYTORCH_ENABLE_MPS_FALLBACK": "1", "SSL_CERT_FILE": "/c.pem"}
    # With the assistant on, the allow-list applies as well.
    assert model_env.model_env(env, strict=True) == {}


# ── on: present, and a turn-off closes it at once ─────────────────────────


@on_only
def test_on_the_assistant_routes_are_registered():
    paths = _client().get("/openapi.json").json()["paths"]
    assert "/api/assistant/settings" in paths
    assert _client().get("/api/assistant/settings", headers=page_headers()).status_code == 200


@on_only
def test_on_model_runs_get_the_allow_listed_environment():
    assert model_env.model_env({"HTTPS_PROXY": "x", "PATH": "/bin"}) == {"PATH": "/bin"}


@on_only
def test_on_a_turn_off_closes_every_route_at_once(state):
    from app.services.app_config import app_config_path

    app_config_path().write_text(json.dumps({"assistant": {"enabled": True}}))
    experimental._reset_for_tests(at_start=True, wanted_now=True)
    client = _client()
    assert client.get("/api/assistant/settings", headers=page_headers()).status_code == 200
    resp = client.put("/api/settings/experimental", headers=page_headers(), json={"assistant": False})
    assert resp.status_code == 200, resp.text
    assert resp.json()["assistant"] == {**resp.json()["assistant"], "enabled": False, "active": False}
    for method, path in ROUTES:
        got = client.request(method, path, headers=page_headers(), json={})
        assert got.status_code == 404, (method, path, got.status_code)  # the live gate, before the restart
    # And the assistant's own "on" is gone: turning the feature back on
    # never resumes sending without a fresh consent.
    stored = json.loads(app_config_path().read_text())
    assert stored["assistant"]["enabled"] is False
    assert stored["experimental"]["assistant"] is False


# ── the switch: Settings ▸ Developer ──────────────────────────────────────


def test_the_switch_is_off_by_default(state):
    experimental._reset_for_tests()
    assert experimental.stored() is False
    assert experimental.wanted() is False
    body = _client().get("/api/settings/experimental").json()
    assert body["assistant"]["enabled"] is False
    assert "not yet been security-reviewed" in body["warning"]


def test_turning_it_on_needs_the_page_secret(state):
    resp = _client().put("/api/settings/experimental", json={"assistant": True, "confirm": True},
                         headers={"origin": "http://127.0.0.1"})
    assert resp.status_code == 403
    assert experimental.stored() is False


def test_turning_it_on_needs_an_explicit_confirm_then_a_restart(state):
    experimental._reset_for_tests(at_start=False, wanted_now=False)
    client = _client()
    resp = client.put("/api/settings/experimental", headers=page_headers(), json={"assistant": True})
    assert resp.status_code == 200
    assert resp.json()["needs_confirmation"] is True
    assert experimental.stored() is False  # nothing saved without the confirm
    resp = client.put("/api/settings/experimental", headers=page_headers(), json={"assistant": True, "confirm": True})
    status = resp.json()["assistant"]
    assert experimental.stored() is True
    assert status["enabled"] is True
    # Started off: the routes come at the next start, and the page says so.
    assert status["active"] is False
    assert status["restart_needed"] is True


def test_the_environment_fixes_the_choice(monkeypatch, state):
    monkeypatch.setenv(experimental.ENV, "0")
    resp = _client().put("/api/settings/experimental", headers=page_headers(), json={"assistant": True, "confirm": True})
    assert resp.status_code == 409
    assert experimental.status()["forced"] is True


def test_a_hosted_deployment_never_offers_it(monkeypatch, state):
    monkeypatch.setenv("PSYNEUVIEW_DEPLOYMENT_MODE", "hosted")
    monkeypatch.setenv(experimental.ENV, "1")
    experimental._reset_for_tests()
    assert experimental.started_on() is False
    assert experimental.live() is False


def test_it_is_listed_in_the_settings_inventory():
    from pathlib import Path

    inventory = (Path(__file__).resolve().parents[2] / "docs" / "settings-inventory.yaml").read_text()
    assert "experimental.assistant" in inventory and "setting-experimental-assistant" in inventory
