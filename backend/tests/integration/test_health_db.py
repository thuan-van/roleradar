"""Health check against a real PostgreSQL. Runs in CI (postgres service container) and
locally when DATABASE_URL is set in the environment or backend/.env; skipped otherwise."""

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

pytestmark = [
    pytest.mark.db,
    pytest.mark.skipif(
        not Settings().database_url,
        reason="DATABASE_URL not configured; no PostgreSQL to test against",
    ),
]


def test_health_reports_live_database() -> None:
    response = TestClient(create_app()).get("/health")

    assert response.status_code == 200, response.json()
    assert response.json()["database"] == "ok"
