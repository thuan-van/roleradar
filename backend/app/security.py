"""Verifies who a request is for.

Next.js authenticates the user, then signs a short-lived token naming them. This service trusts
only that token, never a user id sent in a body, query string or plain header.

Scheduled runs have no user. Their token has its own audience, so get_current_user() refuses it:
only routes that choose get_caller() accept one. That keeps them away from anything that costs
money.
The signing side is frontend/src/lib/auth/internal-token.ts; keep the constants in sync.
"""

from dataclasses import dataclass
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings

ALGORITHM = "HS256"
ISSUER = "roleradar-web"
AUDIENCE = "roleradar-api"
CRON_AUDIENCE = "roleradar-api-cron"
CLOCK_LEEWAY_SECONDS = 5

# auto_error=False: we raise our own 401 so every failure looks the same to the caller.
_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class CurrentUser:
    id: str


@dataclass(frozen=True)
class Caller:
    """A user, or a scheduled run."""

    # Identifies the caller to rate limiters. The prefix keeps a user from sharing cron's.
    key: str


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or missing credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _verify(
    credentials: HTTPAuthorizationCredentials | None, settings: Settings, audiences: list[str]
) -> dict[str, Any]:
    if settings.internal_jwt_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured",
        )
    if credentials is None:
        raise _unauthorized()
    try:
        claims = jwt.decode(
            credentials.credentials,
            settings.internal_jwt_secret.get_secret_value(),
            algorithms=[ALGORITHM],
            issuer=ISSUER,
            audience=audiences,
            leeway=CLOCK_LEEWAY_SECONDS,
            options={"require": ["sub", "iss", "aud", "iat", "exp"]},
        )
    except jwt.InvalidTokenError as exc:
        raise _unauthorized() from exc
    if not claims["sub"]:
        raise _unauthorized()
    return claims


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CurrentUser:
    """FastAPI dependency: the user this request is for, or 401."""
    return CurrentUser(id=_verify(credentials, settings, [AUDIENCE])["sub"])


def get_caller(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Caller:
    """FastAPI dependency: a user or a scheduled run, or 401. Never use it where money is spent."""
    claims = _verify(credentials, settings, [AUDIENCE, CRON_AUDIENCE])
    kind = "cron" if claims["aud"] == CRON_AUDIENCE else "user"
    return Caller(key=f"{kind}:{claims['sub']}")
