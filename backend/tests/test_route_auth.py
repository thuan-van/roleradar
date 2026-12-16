"""Guards every current and future API route: none may answer without a valid user token."""

import re
import time

import jwt
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app

PUBLIC = {"/health", "/livez"}


def test_every_api_route_requires_a_user_token() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret="x" * 32)
    client = TestClient(app)

    routes = [
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        if path not in PUBLIC
        for method in operations
    ]

    assert ("GET", "/api/v1/me") in routes
    for method, path in routes:
        response = client.request(method, re.sub(r"{\w+}", "x", path))
        assert response.status_code == 401, f"{method} {path} is reachable without a token"


def test_a_scheduled_run_reaches_only_the_free_routes() -> None:
    """Above all, never /suggestions, which costs money."""
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret="x" * 32)
    now = int(time.time())
    claims = {"sub": "cron", "iss": "roleradar-web", "aud": "roleradar-api-cron"}
    token = jwt.encode(claims | {"iat": now, "exp": now + 60}, "x" * 32, algorithm="HS256")
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    allowed = {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        if path not in PUBLIC
        for method in operations
        if client.request(method, re.sub(r"{\w+}", "x", path)).status_code != 401
    }
    assert allowed == {
        ("POST", "/api/v1/boards/fetch"),
        ("POST", "/api/v1/match/batch"),
        ("GET", "/api/v1/match/version"),
    }
