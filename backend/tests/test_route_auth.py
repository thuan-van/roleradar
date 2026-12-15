"""Guards every current and future API route: none may answer without a valid user token."""

import re

from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app


def test_every_api_route_requires_a_user_token() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret="x" * 32)
    client = TestClient(app)

    routes = [
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        if path != "/health"
        for method in operations
    ]

    assert ("GET", "/api/v1/me") in routes
    for method, path in routes:
        response = client.request(method, re.sub(r"{\w+}", "x", path))
        assert response.status_code == 401, f"{method} {path} is reachable without a token"
