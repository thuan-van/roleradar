from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel, ConfigDict

from app import __version__
from app.db import DatabaseStatus, get_database_status

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ok", "degraded"]
    version: str
    database: DatabaseStatus


class LiveResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"] = "ok"


@router.get("/livez", response_model=LiveResponse)
async def livez() -> LiveResponse:
    """Is this process up? Render polls this every few seconds, and Next.js uses it to wake us.

    It doesn't touch the database. Otherwise Render would restart a healthy server whenever the
    database was down, and the polling would keep Neon from going to sleep.
    """
    return LiveResponse()


@router.get(
    "/health",
    response_model=HealthResponse,
    responses={503: {"model": HealthResponse, "description": "Database unavailable"}},
)
def health(
    response: Response,
    database: Annotated[DatabaseStatus, Depends(get_database_status)],
) -> HealthResponse:
    """Readiness check: 200 when the database answers `SELECT 1`, 503 otherwise."""
    healthy = database == "ok"
    if not healthy:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return HealthResponse(
        status="ok" if healthy else "degraded",
        version=__version__,
        database=database,
    )
