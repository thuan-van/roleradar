"""Database access. The schema itself is owned by Drizzle in frontend/src/db/schema.ts;
this service never creates or migrates tables."""

import logging
from functools import lru_cache
from typing import Annotated, Literal

from fastapi import Depends
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)

DatabaseStatus = Literal["ok", "down", "not_configured"]

# Neon's free database sleeps when idle and needs a moment to wake.
CONNECT_TIMEOUT_SECONDS = 5


@lru_cache(maxsize=4)
def get_engine(url: str) -> Engine:
    """One pooled engine per URL, created on first use (never at import time)."""
    return create_engine(
        url,
        pool_pre_ping=True,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
    )


def check_database(url: str | None) -> DatabaseStatus:
    """Run `SELECT 1`. Never raises: returns 'down' on any database error."""
    if not url:
        return "not_configured"
    try:
        with get_engine(url).connect() as conn:
            conn.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        # Log the error type only: the message can contain the connection URL.
        logger.warning("Database health check failed: %s", type(exc).__name__)
        return "down"
    return "ok"


def get_database_status(
    settings: Annotated[Settings, Depends(get_settings)],
) -> DatabaseStatus:
    """FastAPI dependency (overridden in tests)."""
    return check_database(settings.database_url)
