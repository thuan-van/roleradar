"""Production settings: refuse unsafe ones, and run without the optional ones."""

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import main
from app.config import Settings

SECRET = "0123456789abcdef" * 4
REMOTE_DB = "postgresql://u:db-password@db.example.com/app"
HOST = "api.example.com"
VALID = {
    "environment": "production",
    "internal_jwt_secret": SECRET,
    "database_url": f"{REMOTE_DB}?sslmode=require&channel_binding=require",
    "allowed_hosts": HOST,
}


def make_settings(**overrides: object) -> Settings:
    return Settings(_env_file=None, **(VALID | overrides))


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in Settings.model_fields:
        monkeypatch.delenv(name.upper(), raising=False)


@pytest.mark.parametrize(
    ("overrides", "setting"),
    [
        ({"internal_jwt_secret": None}, "INTERNAL_JWT_SECRET"),
        ({"internal_jwt_secret": ""}, "INTERNAL_JWT_SECRET"),
        ({"internal_jwt_secret": "too-short"}, "internal_jwt_secret"),
        ({"internal_jwt_secret": "ab" * 32}, "INTERNAL_JWT_SECRET"),
        ({"database_url": None}, "DATABASE_URL"),
        ({"database_url": REMOTE_DB}, "DATABASE_URL"),
        ({"database_url": f"{REMOTE_DB}?sslmode=prefer"}, "DATABASE_URL"),
        ({"database_url": "postgresql://localhost/app?host=db.example.com"}, "DATABASE_URL"),
        ({"database_url": "db-password"}, "DATABASE_URL"),
        ({"allowed_hosts": ""}, "ALLOWED_HOSTS"),
        ({"allowed_hosts": f"{HOST}, *"}, "ALLOWED_HOSTS"),
        ({"anthropic_base_url": "http://localhost:1"}, "ANTHROPIC_BASE_URL"),
        ({"job_boards_base_url": "http://localhost:1"}, "JOB_BOARDS_BASE_URL"),
        ({"environment": "prod"}, "environment"),
    ],
)
def test_refuses_unsafe_settings_without_revealing_them(overrides: dict, setting: str) -> None:
    with pytest.raises(ValidationError) as error:
        make_settings(**overrides)

    message = str(error.value)
    assert setting in message
    for secret in ("db-password", "too-short", "abab", SECRET):
        assert secret not in message


def test_render_counts_as_production_even_without_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RENDER", "true")
    with pytest.raises(ValidationError, match="INTERNAL_JWT_SECRET"):
        Settings(_env_file=None)

    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "app.onrender.com")
    settings = make_settings(environment="development", allowed_hosts="")
    assert settings.is_production
    assert settings.trusted_hosts == ["app.onrender.com"]


def test_development_needs_no_settings() -> None:
    assert not Settings(_env_file=None).is_production


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(main, "get_settings", make_settings)
    return TestClient(main.create_app(), base_url=f"https://{HOST}")


def test_answers_only_to_its_own_host(client: TestClient) -> None:
    assert client.get("/livez").json() == {"status": "ok"}
    assert client.get("/livez", headers={"Host": "evil.example"}).status_code == 400


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_does_not_describe_itself(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 404


def test_never_lets_a_browser_on_another_site_read_a_reply(client: TestClient) -> None:
    headers = {"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"}
    for method in ("GET", "OPTIONS"):
        response = client.request(method, "/livez", headers=headers)
        assert not [name for name in response.headers if name.startswith("access-control-")]


@pytest.fixture
def server() -> Iterator[httpx.Client]:
    """A real Uvicorn process, as Render runs it: production settings and no Anthropic key."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port)],
        cwd=Path(__file__).parents[1],
        env={
            "PATH": os.environ["PATH"],
            "ENVIRONMENT": "production",
            "INTERNAL_JWT_SECRET": SECRET,
            # Nothing listens on port 1: the database is down.
            "DATABASE_URL": "postgresql://127.0.0.1:1/nope",
            "ALLOWED_HOSTS": "127.0.0.1",
            # Blank, so a key in a developer's .env is never used.
            "ANTHROPIC_API_KEY": "",
            "ANTHROPIC_BASE_URL": "",
            "JOB_BOARDS_BASE_URL": "",
        },
    )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False) as http:
            for _ in range(100):
                assert process.poll() is None, "The server didn't start"
                try:
                    http.get("/livez")
                    break
                except httpx.ConnectError:
                    time.sleep(0.1)
            yield http
    finally:
        process.terminate()
        process.wait(timeout=10)


def test_runs_without_an_anthropic_key(server: httpx.Client) -> None:
    now = int(time.time())
    claims = {"sub": "u", "iss": "roleradar-web", "aud": "roleradar-api", "iat": now}
    token = jwt.encode(claims | {"exp": now + 60}, SECRET, algorithm="HS256")
    server.headers["Authorization"] = f"Bearer {token}"

    assert server.get("/livez").status_code == 200
    health = server.get("/health")
    assert (health.status_code, health.json()["database"]) == (503, "down")

    assert server.get("/api/v1/suggestions/status").json() == {"enabled": False}
    body = {
        "resume_text": "Python and PostgreSQL",
        "job_description": "We need Python, PostgreSQL and Docker for this backend role. " * 3,
    }
    match = server.post("/api/v1/match", json=body)
    assert match.status_code == 200, match.text
    assert match.json()["score"] > 0
