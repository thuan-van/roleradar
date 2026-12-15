"""PDF extraction, through the real endpoint and a real worker process."""

import io
import signal
import sys
import time
import zlib
from collections.abc import Iterator

import jwt
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter

from app.api.resumes import MAX_UPLOAD_BYTES
from app.config import Settings, get_settings
from app.main import create_app
from app.resumes import extract as extract_module
from app.resumes.extract import MAX_CHARACTERS, MAX_PAGES, clean_text

SECRET = "x" * 32


def make_pdf(*pages: str, stream: bytes | None = None) -> bytes:
    """A small valid PDF with one line of text per page. `stream` replaces the page content."""
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b""]
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    kids = []
    for text in pages:
        content = stream or zlib.compress(f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode())
        objects.append(
            b"<< /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream"
            % (len(content), content)
        )
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents %d 0 R "
            b"/Resources << /Font << /F1 3 0 R >> >> >>" % len(objects)
        )
        kids.append(b"%d 0 R" % len(objects))
    objects[1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(kids), len(kids))

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\n" % (len(objects) + 1)
    out += b"startxref\n%d\n%%%%EOF\n" % xref
    return bytes(out)


def encrypt(pdf: bytes, user_password: str) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(pdf)))
    writer.encrypt(user_password=user_password, owner_password="owner", algorithm="AES-256")
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@pytest.fixture
def client() -> Iterator[TestClient]:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(internal_jwt_secret=SECRET)
    now = int(time.time())
    claims = {"sub": "u", "iss": "roleradar-web", "aud": "roleradar-api", "iat": now}
    token = jwt.encode(claims | {"exp": now + 60}, SECRET, algorithm="HS256")
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as test_client:
        yield test_client


def post(client: TestClient, body: object, **headers: str):
    return client.post("/api/v1/resumes/extract", content=body, headers=headers)


def assert_rejected(response, status: int, code: str) -> None:
    assert (response.status_code, response.json()) == (status, {"detail": {"code": code}})


def test_extracts_text_from_every_page(client: TestClient) -> None:
    response = post(client, make_pdf("Python and FastAPI", "PostgreSQL"))

    assert response.status_code == 200
    assert response.json() == {"text": "Python and FastAPI\n\nPostgreSQL", "page_count": 2}


def test_accepts_pdf_that_only_restricts_editing(client: TestClient) -> None:
    response = post(client, encrypt(make_pdf("Python"), user_password=""))

    assert response.status_code == 200
    assert response.json()["text"] == "Python"


@pytest.mark.parametrize(
    "body",
    [b"", b"just text", b"PK\x03\x04 a docx", b"x" * 2000 + b"%PDF-1.4"],
    ids=["empty", "text", "zip", "signature-too-late"],
)
def test_rejects_non_pdfs(client: TestClient, body: bytes) -> None:
    # The declared type is irrelevant: only the contents count.
    assert_rejected(post(client, body, **{"Content-Type": "application/pdf"}), 415, "not_pdf")


@pytest.mark.parametrize(
    "body",
    [
        pytest.param(b"%PDF-1.7\ngarbage", id="garbage"),
        pytest.param(make_pdf("Python")[:150], id="truncated"),
        pytest.param(make_pdf(), id="no-pages"),
        pytest.param(
            make_pdf("", stream=zlib.compress(b" " * 200_000_000)), id="decompression-bomb"
        ),
    ],
)
def test_rejects_corrupted_pdfs(client: TestClient, body: bytes) -> None:
    assert_rejected(post(client, body), 422, "unreadable")


def test_rejects_password_protected(client: TestClient) -> None:
    body = encrypt(make_pdf("Python"), user_password="secret")
    assert_rejected(post(client, body), 422, "password_protected")


@pytest.mark.parametrize("text", ["", "   ", "- . -"])
def test_rejects_pdfs_without_text(client: TestClient, text: str) -> None:
    assert_rejected(post(client, make_pdf(text)), 422, "no_text")


@pytest.mark.parametrize(
    "pages", [["a"] * (MAX_PAGES + 1), ["a" * (MAX_CHARACTERS + 1)]], ids=["pages", "characters"]
)
def test_rejects_documents_too_long_for_a_resume(client: TestClient, pages: list[str]) -> None:
    assert_rejected(post(client, make_pdf(*pages)), 422, "too_long")


def test_size_limit(client: TestClient) -> None:
    pdf = make_pdf("Python")
    at_limit = pdf + b"\n" * (MAX_UPLOAD_BYTES - len(pdf))

    assert post(client, at_limit).status_code == 200
    assert_rejected(post(client, at_limit + b"\n"), 413, "too_large")


def test_size_limit_ignores_content_length(client: TestClient) -> None:
    chunk = b"x" * 1024 * 1024
    sent = 0

    def endless() -> Iterator[bytes]:
        nonlocal sent
        for _ in range(50):
            sent += 1
            yield chunk

    assert_rejected(post(client, endless(), **{"Content-Length": "10"}), 413, "too_large")


@pytest.mark.parametrize(
    "script",
    [
        "import time; time.sleep(60)",
        f"import os; os.kill(os.getpid(), {int(signal.SIGKILL)})",
        "raise MemoryError",
        "print('not json')",
    ],
    ids=["hangs", "killed", "out-of-memory", "bad-output"],
)
def test_survives_a_failing_parser(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, script: str
) -> None:
    with monkeypatch.context() as patch:
        patch.setattr(extract_module, "_WORKER_COMMAND", [sys.executable, "-c", script])
        patch.setattr(extract_module, "TIMEOUT_SECONDS", 1)
        started = time.monotonic()
        assert_rejected(post(client, make_pdf("Python")), 422, "unreadable")
        assert time.monotonic() - started < 5

    assert post(client, make_pdf("Python")).status_code == 200


def test_parser_process_gets_no_secrets(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("INTERNAL_JWT_SECRET", "must-not-leak")
    script = (
        "import json, os; "
        "print(json.dumps({'text': str('INTERNAL_JWT_SECRET' in os.environ), 'page_count': 1}))"
    )
    monkeypatch.setattr(extract_module, "_WORKER_COMMAND", [sys.executable, "-c", script])

    assert post(client, make_pdf("Python")).json()["text"] == "False"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("a\x00b\x07c", "abc"),
        ("bad \ud800 surrogate", "bad  surrogate"),
        ("pair 😀", "pair 😀"),
        ("proﬁcient", "proficient"),
        ("a  \r\nb\n\n\n\nc\n", "a\nb\n\nc"),
        ("José 日本語 C++ •", "José 日本語 C++ •"),
    ],
)
def test_clean_text(raw: str, expected: str) -> None:
    assert clean_text(raw) == expected
    clean_text(raw).encode("utf-8")
