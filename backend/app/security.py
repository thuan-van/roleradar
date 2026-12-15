"""Verifies who a request is for.

Next.js authenticates the user, then signs a short-lived token naming them. This service trusts
only that token, never a user id sent in a body, query string or plain header.
The signing side is frontend/src/lib/auth/internal-token.ts; keep the constants in sync.
"""

from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings

ALGORITHM = "HS256"
ISSUER = "roleradar-web"
AUDIENCE = "roleradar-api"
CLOCK_LEEWAY_SECONDS = 5

# auto_error=False: we raise our own 401 so every failure looks the same to the caller.
_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class CurrentUser:
    id: str


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or missing credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CurrentUser:
    """FastAPI dependency: the user this request is for, or 401."""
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
            audience=AUDIENCE,
            leeway=CLOCK_LEEWAY_SECONDS,
            options={"require": ["sub", "iss", "aud", "iat", "exp"]},
        )
    except jwt.InvalidTokenError as exc:
        raise _unauthorized() from exc
    if not claims["sub"]:
        raise _unauthorized()
    return CurrentUser(id=claims["sub"])
