"""The browser's View server log (#729): PsyNeuView's own recent log lines,
with nothing of the user's in them (diagnostics privacy)."""

import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import server_log

client = TestClient(app)
HOME = str(Path.home())


@pytest.fixture(autouse=True)
def _fresh():
    server_log.clear()
    yield
    server_log.clear()


def test_the_apps_own_lines_are_kept_and_served():
    logging.getLogger("app.services.sandbox").info("Model engine restarted on request (1.2s)")
    r = client.get("/api/settings/server-log")
    assert r.status_code == 200
    body = r.json()
    lines = body["lines"]
    assert lines[-1]["message"] == "Model engine restarted on request (1.2s)"
    assert lines[-1]["level"] == "INFO"
    assert lines[-1]["logger"] == "app.services.sandbox"
    assert body["keep"] == server_log.KEEP


def test_other_loggers_are_not_kept():
    """uvicorn's access lines carry request URLs: never kept."""
    logging.getLogger("uvicorn.access").warning('127.0.0.1 - "GET /api/model?path=/Users/x/secret.py"')
    assert all("uvicorn" not in l["logger"] for l in client.get("/api/settings/server-log").json()["lines"])


def test_the_users_files_addresses_and_secrets_are_taken_out():
    log = logging.getLogger("app.api.routes")
    log.info(f"Loaded {HOME}/Documents/lab/my_model.py in 2.0s")
    log.info("Signed in as someone@example.org with token=abc123 and ghp_" + "a" * 36)
    text = "\n".join(l["message"] for l in client.get("/api/settings/server-log").json()["lines"])
    assert "my_model" not in text and "Documents" not in text
    assert "Loaded <file> in 2.0s" in text
    assert "someone@example.org" not in text and "<email>" in text
    assert "abc123" not in text and "ghp_" not in text
    assert HOME not in text


def test_paths_inside_psyneuviews_own_folders_stay_with_home_as_tilde():
    repo = Path(server_log.__file__).resolve().parents[3]
    own = [str(repo)]
    cleaned = server_log.clean(f"Using {repo}/backend/.venv and /tmp/elsewhere/x.py", own=own)
    assert "/backend/.venv" in cleaned
    assert "<file>" in cleaned
    if str(repo).startswith(HOME):
        assert HOME not in cleaned and "~/" in cleaned
    # PsyNeuView's own routes are not files.
    assert server_log.clean("GET /api/settings/info", own=own) == "GET /api/settings/info"


def test_only_the_last_lines_are_kept_and_asked_for():
    log = logging.getLogger("app.test")
    for i in range(server_log.KEEP + 20):
        log.info("line %d", i)
    all_lines = server_log.recent(server_log.KEEP)
    assert len(all_lines) == server_log.KEEP
    assert all_lines[-1]["message"] == f"line {server_log.KEEP + 19}"
    assert len(client.get("/api/settings/server-log?lines=5").json()["lines"]) == 5


def test_a_hosted_deployment_shows_no_server_log(monkeypatch):
    monkeypatch.setenv("PSYNEUVIEW_DEPLOYMENT_MODE", "hosted")
    assert client.get("/api/settings/server-log").status_code == 403
