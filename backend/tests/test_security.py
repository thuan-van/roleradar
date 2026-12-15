"""Internal token verification. These never need a running database."""

import time
from collections.abc import Iterator

import jwt
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings, get_settings
from app.main import create_app

SECRET = "test-secret-that-is-long-enough-for-hs256"


def make_token(*, secret: str = SECRET, algorithm: str = "HS256", **overrides: object) -> str:
    now = int(time.time())
    claims = {
        "sub": "user-1",
        "iss": "roleradar-web",
        "aud": "roleradar-api",
        "iat": now,
        "exp": now + 60,
    } | overrides
    claims = {name: value for name, value in claims.items() if value is not None}
    return jwt.encode(claims, secret, algorithm=algorithm)


def make_client(secret: str | None) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret=secret)
    return TestClient(app)


@pytest.fixture
def client() -> Iterator[TestClient]:
    with make_client(SECRET) as test_client:
        yield test_client


def get_me(client: TestClient, token: str):
    return client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})


def test_valid_token_identifies_user(client: TestClient) -> None:
    response = get_me(client, make_token())

    assert response.status_code == 200
    assert response.json() == {"user_id": "user-1"}


def test_missing_header_is_rejected(client: TestClient) -> None:
    response = client.get("/api/v1/me")

    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "Bearer"


@pytest.mark.parametrize(
    "token",
    [
        pytest.param("not-a-jwt", id="garbage"),
        pytest.param(make_token(secret="another-secret-that-is-long-enough!!"), id="wrong-secret"),
        pytest.param(make_token(secret="", algorithm="none"), id="alg-none"),
        pytest.param(make_token(exp=int(time.time()) - 60), id="expired"),
        pytest.param(make_token(iss="someone-else"), id="wrong-issuer"),
        pytest.param(make_token(aud="another-api"), id="wrong-audience"),
        pytest.param(make_token(sub=""), id="empty-sub"),
        *[
            pytest.param(make_token(**{claim: None}), id=f"missing-{claim}")
            for claim in ("sub", "iss", "aud", "iat", "exp")
        ],
    ],
)
def test_bad_tokens_are_rejected(client: TestClient, token: str) -> None:
    response = get_me(client, token)

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid or missing credentials"}


@pytest.mark.parametrize("secret", [None, ""])
def test_fails_closed_when_secret_not_configured(
    monkeypatch: pytest.MonkeyPatch, secret: str | None
) -> None:
    monkeypatch.delenv("INTERNAL_JWT_SECRET", raising=False)

    assert get_me(make_client(secret), make_token()).status_code == 503


def test_short_secret_is_refused() -> None:
    with pytest.raises(ValidationError) as error:
        Settings(internal_jwt_secret="too-short")

    assert "too-short" not in str(error.value)
