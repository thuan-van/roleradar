"""Turns PDF bytes into clean text.

Uploaded PDFs are untrusted: one can loop forever or exhaust memory, and Python can't stop a
running thread. So `extract_text` hands the bytes to a separate process (worker.py), which can be
killed without affecting the server. Only `parse_pdf` touches the PDF, and only in that process.
"""

import io
import json
import re
import subprocess
import sys
import unicodedata
from dataclasses import asdict, dataclass
from enum import StrEnum
from pathlib import Path

MAX_PAGES = 20
MAX_CHARACTERS = 50_000
# Render's free plan gives a tenth of a CPU, so a second of work can take ten on the clock.
TIMEOUT_SECONDS = 30
CPU_SECONDS = 10

# Viewers accept a little junk before the signature, so look slightly past the start.
_SIGNATURE = b"%PDF-"
_SIGNATURE_WINDOW = 1024

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
_WORKER_COMMAND = [sys.executable, "-m", "app.resumes.worker"]


class ExtractionErrorCode(StrEnum):
    """Keep in sync with frontend/src/lib/resumes/upload.ts, which holds the user-facing text."""

    TOO_LARGE = "too_large"
    NOT_PDF = "not_pdf"
    UNREADABLE = "unreadable"
    PASSWORD_PROTECTED = "password_protected"
    NO_TEXT = "no_text"
    TOO_LONG = "too_long"


class ExtractionError(Exception):
    def __init__(self, code: ExtractionErrorCode) -> None:
        super().__init__(code.value)
        self.code = code


@dataclass(frozen=True)
class ExtractedText:
    text: str
    page_count: int


def extract_text(data: bytes) -> ExtractedText:
    """Extract text in a separate process. Raises ExtractionError for any file we can't use."""
    if _SIGNATURE not in data[:_SIGNATURE_WINDOW]:
        raise ExtractionError(ExtractionErrorCode.NOT_PDF)
    try:
        result = subprocess.run(
            _WORKER_COMMAND,
            input=data,
            capture_output=True,
            timeout=TIMEOUT_SECONDS,
            cwd=_BACKEND_ROOT,
            # An empty environment keeps our secrets out of the process handling untrusted input.
            env={},
            check=True,
        )
        output = json.loads(result.stdout)
    except (subprocess.SubprocessError, ValueError) as exc:
        # Timed out, killed, or crashed.
        raise ExtractionError(ExtractionErrorCode.UNREADABLE) from exc
    if "error" in output:
        raise ExtractionError(ExtractionErrorCode(output["error"]))
    return ExtractedText(**output)


def run_worker(data: bytes) -> str:
    """The worker's side of `extract_text`: always returns JSON."""
    try:
        return json.dumps(asdict(parse_pdf(data)))
    except ExtractionError as exc:
        return json.dumps({"error": exc.code})


def parse_pdf(data: bytes) -> ExtractedText:
    from pypdf import PdfReader  # Imported here so the server process never loads the parser.

    try:
        reader = PdfReader(io.BytesIO(data))
        # Many PDFs are encrypted only to restrict editing, and open with an empty password.
        if reader.is_encrypted and not reader.decrypt(""):
            raise ExtractionError(ExtractionErrorCode.PASSWORD_PROTECTED)
        page_count = len(reader.pages)
        if page_count > MAX_PAGES:
            raise ExtractionError(ExtractionErrorCode.TOO_LONG)
        text = clean_text("\n\n".join(page.extract_text() for page in reader.pages))
    except ExtractionError:
        raise
    except Exception as exc:  # Malformed files raise nearly anything: KeyError, RecursionError…
        raise ExtractionError(ExtractionErrorCode.UNREADABLE) from exc

    if page_count == 0:
        raise ExtractionError(ExtractionErrorCode.UNREADABLE)
    if not any(character.isalnum() for character in text):
        raise ExtractionError(ExtractionErrorCode.NO_TEXT)
    if len(text) > MAX_CHARACTERS:
        raise ExtractionError(ExtractionErrorCode.TOO_LONG)
    return ExtractedText(text=text, page_count=page_count)


def clean_text(text: str) -> str:
    """Make extracted text safe to store and easier to match."""
    # Join valid surrogate pairs and drop broken ones, which can't be encoded as UTF-8.
    text = text.encode("utf-16", "surrogatepass").decode("utf-16", "ignore")
    # Split ligatures and similar forms, so a PDF's "ﬁ" matches a typed "fi".
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # Drop control characters. PostgreSQL rejects null bytes in text outright.
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) != "Cc")
    text = re.sub(r"[ \t]+\n", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()
