"""Downloads a company's public job board from Greenhouse or Lever.

Nothing a user types ever becomes a URL. The host is a constant chosen by provider, and the board
token may only contain characters that can't change where the request goes.
"""

import asyncio
import json
from enum import StrEnum

import httpx
from anyio import to_thread

from app.boards.normalize import Board, NormalizationError, Source, normalize

BOARD_URLS = {
    Source.GREENHOUSE: ("https://boards-api.greenhouse.io", "/v1/boards/{}/jobs?content=true"),
    Source.LEVER: ("https://api.lever.co", "/v0/postings/{}?mode=json"),
}
# Keep in sync with frontend/src/lib/boards/input.ts and the CHECK on job_boards.token.
TOKEN_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$"

# The whole download. Next.js waits a little longer (board-actions.ts).
DEADLINE_SECONDS = 25
# After decompression. The largest board seen while building this was 12 MB.
MAX_BYTES = 30_000_000

MIN_RETRY_SECONDS = 60
MAX_RETRY_SECONDS = 60 * 60
DEFAULT_RETRY_SECONDS = 15 * 60


class BoardErrorCode(StrEnum):
    """Keep in sync with frontend/src/lib/boards/result.ts, which holds the user-facing text."""

    NOT_FOUND = "not_found"
    RATE_LIMITED = "rate_limited"  # By Greenhouse or Lever.
    TIMEOUT = "timeout"
    UNAVAILABLE = "unavailable"
    INVALID_RESPONSE = "invalid_response"
    TOO_LARGE = "too_large"
    BUSY = "busy"  # By our own limits.


class BoardError(Exception):
    def __init__(self, code: BoardErrorCode, retry_after: int | None = None) -> None:
        super().__init__(code.value)
        self.code = code
        self.retry_after = retry_after


def create_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        follow_redirects=False,  # A redirect could point anywhere.
        trust_env=False,
        timeout=DEADLINE_SECONDS,
        headers={"Accept": "application/json"},
    )


async def fetch_board(
    http: httpx.AsyncClient, source: Source, token: str, base_url: str | None = None
) -> Board:
    """Download and clean a board. `base_url` is only for tests (Settings.job_boards_base_url)."""
    host, path = BOARD_URLS[source]
    try:
        async with asyncio.timeout(DEADLINE_SECONDS):
            body = await _download(http, (base_url or host) + path.format(token))
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise BoardError(BoardErrorCode.TIMEOUT) from exc
    except httpx.DecodingError as exc:
        raise BoardError(BoardErrorCode.INVALID_RESPONSE) from exc
    except httpx.HTTPError as exc:
        raise BoardError(BoardErrorCode.UNAVAILABLE) from exc
    # In a thread: a large board takes long enough to hold up other requests.
    return await to_thread.run_sync(_parse, source, body)


async def _download(http: httpx.AsyncClient, url: str) -> bytes:
    async with http.stream("GET", url) as response:
        if response.status_code == 404:
            raise BoardError(BoardErrorCode.NOT_FOUND)
        if response.status_code == 429:
            raise BoardError(BoardErrorCode.RATE_LIMITED, _retry_after(response))
        if response.status_code != 200:
            raise BoardError(BoardErrorCode.UNAVAILABLE)
        body = bytearray()
        async for chunk in response.aiter_bytes():
            body += chunk
            if len(body) > MAX_BYTES:
                raise BoardError(BoardErrorCode.TOO_LARGE)
        return bytes(body)


def _retry_after(response: httpx.Response) -> int:
    value = response.headers.get("retry-after", "")
    # It can also be a date, or missing.
    seconds = int(value) if value.isascii() and value.isdigit() else DEFAULT_RETRY_SECONDS
    return min(max(seconds, MIN_RETRY_SECONDS), MAX_RETRY_SECONDS)


def _parse(source: Source, body: bytes) -> Board:
    try:
        return normalize(source, json.loads(body))
    except NormalizationError as exc:
        code = BoardErrorCode.TOO_LARGE if exc.too_large else BoardErrorCode.INVALID_RESPONSE
        raise BoardError(code) from exc
    except (ValueError, RecursionError) as exc:
        raise BoardError(BoardErrorCode.INVALID_RESPONSE) from exc
