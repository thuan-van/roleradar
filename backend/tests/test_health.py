"""Health endpoint unit tests. These never need a running database."""

import time
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app import __version__
from app.config import Settings
from app.db import DatabaseStatus, check_database, get_database_status
from app.main import create_app


@pytest.fixture
def client_with_db_status() -> Iterator[object]:
    app = create_app()

    def make(db_status: DatabaseStatus) -> TestClient:
        app.dependency_overrides[get_database_status] = lambda: db_status
        return TestClient(app)

    yield make
    app.dependency_overrides.clear()


def test_health_ok_when_database_up(client_with_db_status) -> None:
    response = client_with_db_status("ok").get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__, "database": "ok"}


@pytest.mark.parametrize("db_status", ["down", "not_configured"])
def test_health_degraded_when_database_unavailable(client_with_db_status, db_status) -> None:
    response = client_with_db_status(db_status).get("/health")

    assert response.status_code == 503
    assert response.json() == {
        "status": "degraded",
        "version": __version__,
        "database": db_status,
    }


def test_check_database_not_configured() -> None:
    assert check_database(None) == "not_configured"


def test_check_database_unreachable_returns_down_quickly() -> None:
    # Port 1 on localhost refuses connections immediately; nothing listens there.
    url = Settings(database_url="postgresql://postgres@127.0.0.1:1/nope").database_url

    started = time.monotonic()
    assert check_database(url) == "down"
    assert time.monotonic() - started < 5


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("postgresql://u@h:5432/db", "postgresql+psycopg://u@h:5432/db"),
        ("postgres://u:p@h/db", "postgresql+psycopg://u:p@h/db"),
        ("postgresql+psycopg://u@h/db", "postgresql+psycopg://u@h/db"),
        ("   ", None),
        ("", None),
    ],
)
def test_database_url_normalization(raw: str, expected: str | None) -> None:
    assert Settings(database_url=raw).database_url == expected


def test_large_replies_are_compressed() -> None:
    response = TestClient(create_app()).get("/openapi.json", headers={"Accept-Encoding": "gzip"})

    assert response.headers["content-encoding"] == "gzip"
