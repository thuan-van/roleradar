import logging
from collections.abc import AsyncIterator
from datetime import datetime
from functools import lru_cache
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.boards.client import (
    TOKEN_PATTERN,
    BoardError,
    BoardErrorCode,
    create_http_client,
    fetch_board,
)
from app.boards.normalize import Source
from app.config import Settings, get_settings
from app.matching.seniority import Seniority
from app.security import Caller, get_caller
from app.suggestions.limits import LimitReachedError, RequestLimiter, TooBusyError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/boards", tags=["boards"], dependencies=[Depends(get_caller)])

_STATUS_BY_CODE = {
    BoardErrorCode.NOT_FOUND: status.HTTP_404_NOT_FOUND,
    BoardErrorCode.RATE_LIMITED: status.HTTP_503_SERVICE_UNAVAILABLE,
    BoardErrorCode.TIMEOUT: status.HTTP_504_GATEWAY_TIMEOUT,
    BoardErrorCode.UNAVAILABLE: status.HTTP_502_BAD_GATEWAY,
    BoardErrorCode.INVALID_RESPONSE: status.HTTP_502_BAD_GATEWAY,
    BoardErrorCode.TOO_LARGE: status.HTTP_502_BAD_GATEWAY,
    BoardErrorCode.BUSY: status.HTTP_429_TOO_MANY_REQUESTS,
}


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class BoardRequest(StrictModel):
    source: Source
    token: Annotated[str, Field(pattern=TOKEN_PATTERN)]


class JobOut(StrictModel):
    external_id: str
    title: str
    department: str | None
    location: str | None
    remote: bool
    description: str | None
    url: str
    posted_at: datetime | None
    seniority: Seniority
    is_engineering: bool
    is_us: bool | None
    is_english: bool | None


class BoardResponse(StrictModel):
    company: str | None
    jobs: list[JobOut]
    skipped: Annotated[int, Field(ge=0)]


@lru_cache
def get_board_limiter() -> RequestLimiter:
    # "Sync all" downloads every board a user follows in a row: MAX_TRACKED_BOARDS (20) in
    # frontend/src/lib/boards/result.ts. Still only one at a time per user.
    return RequestLimiter(per_minute=30, max_running=3)


async def get_http_client() -> AsyncIterator[httpx.AsyncClient]:
    """FastAPI dependency (overridden in tests)."""
    async with create_http_client() as http:
        yield http


@router.post("/fetch", response_model=BoardResponse)
async def fetch(
    body: BoardRequest,
    caller: Annotated[Caller, Depends(get_caller)],
    settings: Annotated[Settings, Depends(get_settings)],
    limiter: Annotated[RequestLimiter, Depends(get_board_limiter)],
    http: Annotated[httpx.AsyncClient, Depends(get_http_client)],
) -> BoardResponse:
    """Download a company's open postings. Nothing is stored."""
    try:
        with limiter.slot(caller.key):
            board = await fetch_board(http, body.source, body.token, settings.job_boards_base_url)
    except (LimitReachedError, TooBusyError) as exc:
        raise _http_error(body, BoardError(BoardErrorCode.BUSY)) from exc
    except BoardError as exc:
        raise _http_error(body, exc) from exc
    logger.info(
        "Board %s/%s: %d postings, %d skipped",
        body.source,
        body.token,
        len(board.jobs),
        board.skipped,
    )
    return BoardResponse.model_validate(board)


def _http_error(body: BoardRequest, error: BoardError) -> HTTPException:
    logger.info("Board %s/%s failed: %s", body.source, body.token, error.code)
    detail: dict[str, str | int] = {"code": error.code}
    if error.retry_after is not None:
        detail["retry_after_seconds"] = error.retry_after
    return HTTPException(status_code=_STATUS_BY_CODE[error.code], detail=detail)
