"""Job boards: the request we send, and what we make of the reply. No network is used."""

import asyncio
import html
import json
import re
import time
from collections.abc import Callable
from pathlib import Path

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.boards import get_board_limiter, get_http_client
from app.api.match import MAX_DESCRIPTION_CHARACTERS as MATCH_DESCRIPTION_LIMIT
from app.api.match import MAX_TITLE_CHARACTERS as MATCH_TITLE_LIMIT
from app.boards import client as client_module
from app.boards import normalize as normalize_module
from app.boards.client import create_http_client
from app.boards.normalize import Source, html_to_text, normalize
from app.config import Settings, get_settings
from app.main import create_app
from app.suggestions.limits import RequestLimiter

SECRET = "x" * 32
REPO = Path(__file__).resolve().parents[2]


def greenhouse_job(**changes: object) -> dict:
    return {
        "id": 101,
        "title": " Software Engineer,  New Grad ",
        "company_name": "Acme",
        "absolute_url": "https://careers.acme.com/jobs/101",
        "location": {"name": "Remote - US"},
        "departments": [{"id": 1, "name": "Engineering"}],
        "first_published": "2026-11-19T21:12:00-05:00",
        "content": html.escape("<h2>About</h2><p>R&amp;D&nbsp;team</p><ul><li>Python</li></ul>"),
    } | changes


def lever_job(**changes: object) -> dict:
    return {
        "id": "f5a0963a-ca1a-4140-b9e6-dbf6072093fe",
        "text": "Backend Engineer",
        "hostedUrl": "https://jobs.lever.co/acme/f5a0963a",
        "categories": {
            "department": "Engineering",
            "team": "Backend",
            "location": "Palo Alto",
            "allLocations": ["Palo Alto", "New York"],
        },
        "createdAt": 1694459515474,
        "workplaceType": "hybrid",
        "descriptionPlain": "Build things.",
        "lists": [{"text": "What you need", "content": "<li>Go</li><li>SQL</li>"}],
        "additionalPlain": "Great benefits.",
    } | changes


# --- Normalizing -------------------------------------------------------------------------------


def test_greenhouse_posting():
    board = normalize(Source.GREENHOUSE, {"jobs": [greenhouse_job()]})
    [job] = board.jobs
    assert (board.company, board.skipped) == ("Acme", 0)
    assert (job.external_id, job.title) == ("101", "Software Engineer, New Grad")
    assert (job.department, job.location, job.remote) == ("Engineering", "Remote - US", True)
    assert job.description == "About\n\nR&D team\n\n• Python"
    assert job.posted_at is not None
    assert job.posted_at.isoformat() == "2026-11-20T02:12:00+00:00"
    assert (job.seniority, job.is_engineering) == ("entry", True)
    assert (job.is_us, job.is_english) == (True, None)


def test_lever_posting():
    board = normalize(Source.LEVER, [lever_job()])
    [job] = board.jobs
    assert board.company is None
    assert (job.department, job.location) == ("Engineering / Backend", "Palo Alto; New York")
    assert job.remote is False
    assert job.description == "Build things.\n\nWhat you need\n• Go\n• SQL\n\nGreat benefits."
    assert job.posted_at is not None and job.posted_at.year == 2023


def test_years_in_the_description_set_the_level():
    lists = [{"text": "What you need", "content": "<li>6+ years of experience</li>"}]
    [job] = normalize(Source.LEVER, [lever_job(lists=lists)]).jobs
    assert job.seniority == "senior"


def test_html_becomes_plain_text():
    assert html_to_text("<script>steal()</script><style>p{}</style><p>Hi</p>") == "Hi"
    assert html_to_text("<li><p>Python</p></li>") == "• Python"
    assert html_to_text('<img src=x onerror="steal()">Hello<br>there') == "Hello\nthere"
    assert html_to_text("broken <b>tag") == "broken tag"


def test_escaped_script_is_removed():
    content = html.escape("<script>steal()</script><p>Real text</p>")
    [job] = normalize(Source.GREENHOUSE, {"jobs": [greenhouse_job(content=content)]}).jobs
    assert job.description == "Real text"


@pytest.mark.parametrize(
    "changes",
    [
        {"id": None},
        {"id": True},
        {"title": "  "},
        {"title": 5},
        {"absolute_url": "javascript:alert(1)"},
        {"absolute_url": "https://"},
        {"absolute_url": None},
    ],
)
def test_unusable_postings_are_skipped_and_counted(changes):
    board = normalize(
        Source.GREENHOUSE, {"jobs": [greenhouse_job(), "junk", greenhouse_job(id=7) | changes]}
    )
    assert [job.external_id for job in board.jobs] == ["101"]
    assert board.skipped == 2


def test_odd_optional_fields_are_ignored():
    [job] = normalize(
        Source.LEVER,
        [lever_job(categories=None, createdAt=10**30, lists="x", descriptionPlain=None)],
    ).jobs
    assert (job.department, job.location, job.posted_at) == (None, None, None)


def test_long_text_is_cut_to_what_the_matcher_accepts():
    [job] = normalize(
        Source.GREENHOUSE, {"jobs": [greenhouse_job(title="t" * 500, content="word " * 9_000)]}
    ).jobs
    assert len(job.title) == normalize_module.MAX_TITLE_CHARACTERS == MATCH_TITLE_LIMIT
    assert normalize_module.MAX_DESCRIPTION_CHARACTERS == MATCH_DESCRIPTION_LIMIT
    assert len(job.description or "") in range(19_990, 20_001)


def test_repeated_ids_are_merged():
    assert len(normalize(Source.LEVER, [lever_job(), lever_job()]).jobs) == 1


# --- The endpoint ------------------------------------------------------------------------------

Reply = Callable[[httpx.Request], httpx.Response]


def make_client(reply: Reply, limiter: RequestLimiter | None = None) -> TestClient:
    app = create_app()
    config = Settings(_env_file=None, internal_jwt_secret=SECRET, job_boards_base_url=None)
    limits = limiter or RequestLimiter(per_minute=100)

    async def http():
        # The real settings, with only the network replaced.
        real = create_http_client()
        real._transport = httpx.MockTransport(reply)
        async with real:
            yield real

    app.dependency_overrides[get_settings] = lambda: config
    app.dependency_overrides[get_board_limiter] = lambda: limits
    app.dependency_overrides[get_http_client] = http
    now = int(time.time())
    claims = {"sub": "u", "iss": "roleradar-web", "aud": "roleradar-api", "iat": now}
    token = jwt.encode(claims | {"exp": now + 60}, SECRET, algorithm="HS256")
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


def fetch(client: TestClient, source: str = "greenhouse", token: str = "acme"):
    return client.post("/api/v1/boards/fetch", json={"source": source, "token": token})


def code(response: httpx.Response) -> str:
    return response.json()["detail"]["code"]


@pytest.mark.parametrize(
    ("source", "reply", "url"),
    [
        (
            "greenhouse",
            {"jobs": [greenhouse_job()]},
            "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
        ),
        ("lever", [lever_job()], "https://api.lever.co/v0/postings/acme?mode=json"),
    ],
)
def test_asks_only_the_official_host(source, reply, url):
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, json=reply)

    response = fetch(make_client(handler), source)
    assert response.status_code == 200
    assert len(response.json()["jobs"]) == 1
    assert asked == [url]


@pytest.mark.parametrize(
    "token",
    [
        *("", "../x", "a/b", "a?b", "a#b", "a@evil.com", "a%2fb", "a.b", "a b", "a\n", "-a"),
        *("https://evil.com", "//evil.com", "é", "a" * 101),
    ],
)
def test_unsafe_tokens_never_cause_a_request(token):
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError(f"requested {request.url}")

    assert fetch(make_client(handler), token=token).status_code == 422
    assert fetch(make_client(handler), source="evil.com").status_code == 422


def test_redirects_are_not_followed():
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request.url.host)
        return httpx.Response(302, headers={"location": "http://169.254.169.254/"})

    assert code(fetch(make_client(handler))) == "unavailable"
    assert asked == ["boards-api.greenhouse.io"]


@pytest.mark.parametrize(
    ("status", "body", "expected"),
    [
        (404, b"{}", "not_found"),
        (500, b"oops", "unavailable"),
        (403, b"", "unavailable"),
        (200, b"<html>", "invalid_response"),
        (200, b'{"jobs": [', "invalid_response"),
        (200, b'{"error": "x"}', "invalid_response"),
        (200, b"[" * 100_000, "invalid_response"),
        (200, b'{"jobs": [1, 2]}', "invalid_response"),
        (200, b"\xff\xfe\x00", "invalid_response"),
    ],
)
def test_bad_replies_have_a_code(status, body, expected):
    response = fetch(make_client(lambda _: httpx.Response(status, content=body)))
    assert response.status_code >= 400
    assert code(response) == expected


@pytest.mark.parametrize(
    ("header", "seconds"),
    [("120", 120), ("0", 60), ("999999", 3600), ("Wed, 21 Oct 2026 07:28:00 GMT", 900), ("", 900)],
)
def test_provider_rate_limit_says_when_to_retry(header, seconds):
    reply = httpx.Response(429, headers={"retry-after": header})
    response = fetch(make_client(lambda _: reply))
    assert response.json()["detail"] == {"code": "rate_limited", "retry_after_seconds": seconds}


@pytest.mark.parametrize(
    ("error", "expected"),
    [(httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "unavailable")],
)
def test_network_failures(error, expected):
    def handler(request: httpx.Request) -> httpx.Response:
        raise error("failed", request=request)

    assert code(fetch(make_client(handler))) == expected


def test_slow_download_hits_the_deadline(monkeypatch):
    monkeypatch.setattr(client_module, "DEADLINE_SECONDS", 0.05)

    async def handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return httpx.Response(200, json=[])

    assert code(fetch(make_client(handler))) == "timeout"


def test_oversized_boards_are_refused(monkeypatch):
    postings = [lever_job(id=str(n)) for n in range(3)]
    client = make_client(lambda _: httpx.Response(200, content=json.dumps(postings).encode()))
    assert fetch(client, "lever").status_code == 200

    monkeypatch.setattr(normalize_module, "MAX_JOBS", 2)
    assert code(fetch(client, "lever")) == "too_large"
    monkeypatch.setattr(client_module, "MAX_BYTES", 100)
    assert code(fetch(client, "lever")) == "too_large"


def test_an_empty_board_is_fine():
    response = fetch(make_client(lambda _: httpx.Response(200, json=[])), "lever")
    assert response.json() == {"company": None, "jobs": [], "skipped": 0}


def test_our_own_limit():
    limiter = RequestLimiter(per_minute=1)
    client = make_client(lambda _: httpx.Response(200, json=[]), limiter)
    assert fetch(client, "lever").status_code == 200
    response = fetch(client, "lever")
    assert (response.status_code, code(response)) == (429, "busy")


@pytest.mark.parametrize(
    "url", ["https://evil.com", "http://evil.com", "http://localhost@evil.com", "http://10.0.0.1"]
)
def test_the_test_setting_cannot_point_elsewhere(url):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, job_boards_base_url=url)


def test_every_board_a_user_follows_can_be_synced_in_a_row():
    limiter = get_board_limiter.__wrapped__()
    source = (REPO / "frontend/src/lib/boards/result.ts").read_text(encoding="utf-8")
    followed = re.search(r"MAX_TRACKED_BOARDS = (\d+);", source)
    assert followed is not None
    for _ in range(int(followed[1])):
        with limiter.slot("user"):
            pass
