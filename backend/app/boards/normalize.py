"""Turns Greenhouse and Lever replies into one common shape, with descriptions as plain text."""

import html
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlsplit

from app.boards.language import is_english
from app.boards.region import is_in_us, is_remote, is_us_country
from app.matching.seniority import Seniority, find_seniority, is_engineering_title
from app.resumes.extract import clean_text

MAX_JOBS = 2_000
# Keep the next two in sync with app/api/match.py, so every posting can be scored.
MAX_DESCRIPTION_CHARACTERS = 20_000
MAX_TITLE_CHARACTERS = 200
MAX_LABEL_CHARACTERS = 200
MAX_URL_CHARACTERS = 2_000
MAX_ID_CHARACTERS = 100
# Cut before parsing, so one absurd posting can't tie up the server.
MAX_HTML_CHARACTERS = 200_000
# Template text some companies leave in the location field.
_PLACEHOLDER = re.compile(r"n/?a|location|", re.IGNORECASE)


class Source(StrEnum):
    GREENHOUSE = "greenhouse"
    LEVER = "lever"


class NormalizationError(Exception):
    def __init__(self, *, too_large: bool = False) -> None:
        super().__init__("too large" if too_large else "unexpected format")
        self.too_large = too_large


@dataclass(frozen=True)
class NormalizedJob:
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
    """None if no place we know is named."""
    is_english: bool | None
    """None if the description is too short to tell."""


@dataclass(frozen=True)
class Board:
    company: str | None
    """Lever doesn't say."""
    jobs: list[NormalizedJob]
    skipped: int
    """Postings we couldn't use. They may still be open, so the caller mustn't close any."""


def normalize(source: Source, data: Any) -> Board:
    items = data.get("jobs") if source is Source.GREENHOUSE and isinstance(data, dict) else data
    if not isinstance(items, list):
        raise NormalizationError
    if len(items) > MAX_JOBS:
        raise NormalizationError(too_large=True)

    adapter = _greenhouse_job if source is Source.GREENHOUSE else _lever_job
    jobs: dict[str, NormalizedJob] = {}
    skipped = 0
    for item in items:
        job = adapter(item) if isinstance(item, dict) else None
        if job is None:
            skipped += 1
        else:
            jobs.setdefault(job.external_id, job)
    if items and not jobs:
        raise NormalizationError

    company = None
    if source is Source.GREENHOUSE:
        names = (_line(i.get("company_name")) for i in items if isinstance(i, dict))
        company = next((name for name in names if name), None)
    return Board(company=company, jobs=list(jobs.values()), skipped=skipped)


def _greenhouse_job(item: dict[str, Any]) -> NormalizedJob | None:
    location = _line(_dict(item.get("location")).get("name"))
    offices = [_dict(office) for office in _list(item.get("offices"))]
    is_us = is_in_us(location)
    if is_us is None:
        # Some companies only write "Hybrid" or "N/A" here. The offices then say where it is.
        places = [office.get(key) for office in offices for key in ("name", "location")]
        is_us = is_in_us("; ".join(map(_text, places)))
        names = _join([office.get("name") for office in offices], "; ")
        written = None if _PLACEHOLDER.fullmatch(location or "") else location
        location = _join([written, names], " · ")
    departments = [_dict(d).get("name") for d in _list(item.get("departments"))]
    # The HTML arrives escaped ("&lt;p&gt;"), so it has to be unescaped once before parsing.
    content = html.unescape(_text(item.get("content"))[:MAX_HTML_CHARACTERS])
    return _job(
        external_id=item.get("id"),
        title=item.get("title"),
        department=_join(departments, ", "),
        location=location,
        remote=is_remote(location),
        is_us=is_us,
        description=html_to_text(content),
        url=item.get("absolute_url"),
        posted_at=_iso_date(item.get("first_published")),
    )


def _lever_job(item: dict[str, Any]) -> NormalizedJob | None:
    categories = _dict(item.get("categories"))
    sections = [_text(item.get("descriptionPlain"))]
    for section in map(_dict, _list(item.get("lists"))):
        content = _text(section.get("content"))[:MAX_HTML_CHARACTERS]
        sections.append(f"{_text(section.get('text'))}\n{html_to_text(content)}")
    sections.append(_text(item.get("additionalPlain")))
    location = _join(_list(categories.get("allLocations")), "; ") or _line(
        categories.get("location")
    )
    is_us = is_in_us(location)
    return _job(
        external_id=item.get("id"),
        title=item.get("text"),
        department=_join([categories.get("department"), categories.get("team")], " / "),
        location=location,
        remote=item.get("workplaceType") == "remote" or is_remote(location),
        is_us=is_us_country(item.get("country")) if is_us is None else is_us,
        description="\n\n".join(section for section in sections if section.strip()),
        url=item.get("hostedUrl"),
        posted_at=_epoch_date(item.get("createdAt")),
    )


def _job(
    *,
    external_id: Any,
    title: Any,
    department: str | None,
    location: str | None,
    remote: bool,
    is_us: bool | None,
    description: str,
    url: Any,
    posted_at: datetime | None,
) -> NormalizedJob | None:
    """None if the posting lacks something we need to identify, show or open it."""
    if isinstance(external_id, bool) or not isinstance(external_id, int | str):
        return None
    identifier = str(external_id)
    # Truncating an id could merge two postings.
    if not identifier or clean_text(identifier) != identifier:
        return None
    if len(identifier) > MAX_ID_CHARACTERS:
        return None
    clean_title = _line(title, MAX_TITLE_CHARACTERS)
    clean_url = _web_url(url)
    if clean_title is None or clean_url is None:
        return None
    text = clean_text(description[: MAX_HTML_CHARACTERS * 2])[:MAX_DESCRIPTION_CHARACTERS].rstrip()
    return NormalizedJob(
        external_id=identifier,
        title=clean_title,
        department=department,
        location=location,
        remote=remote,
        description=text or None,
        url=clean_url,
        posted_at=posted_at,
        seniority=find_seniority(clean_title, text),
        is_engineering=is_engineering_title(clean_title),
        is_us=is_us,
        is_english=is_english(text),
    )


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _line(value: Any, limit: int = MAX_LABEL_CHARACTERS) -> str | None:
    """Clean text on a single line, or None if there is none."""
    line = " ".join(clean_text(_text(value)).split())
    return line[:limit].rstrip() or None


def _join(values: list[Any], separator: str) -> str | None:
    lines = dict.fromkeys(line for line in map(_line, values) if line)
    return _line(separator.join(lines))


def _web_url(value: Any) -> str | None:
    """Only http(s): a stored javascript: link would run code when clicked."""
    url = _text(value).strip()
    if not url or len(url) > MAX_URL_CHARACTERS or clean_text(url) != url or " " in url:
        return None
    try:
        parts = urlsplit(url)
        valid = parts.scheme in ("http", "https") and bool(parts.hostname)
    except ValueError:
        return None
    return url if valid else None


def _iso_date(value: Any) -> datetime | None:
    try:
        date = datetime.fromisoformat(_text(value))
        return date.astimezone(UTC) if date.tzinfo else date.replace(tzinfo=UTC)
    except (ValueError, OverflowError):
        return None


def _epoch_date(value: Any) -> datetime | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    try:
        return datetime.fromtimestamp(value / 1000, UTC)
    except (ValueError, OverflowError, OSError):
        return None


_BLOCKS = {
    *("address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "footer", "h1", "h2"),
    *("h3", "h4", "h5", "h6", "header", "hr", "li", "ol", "p", "pre", "section", "table", "tr"),
    "ul",
}
_HIDDEN = {"script", "style"}


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._hidden = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _HIDDEN:
            self._hidden = True
        elif tag == "li":
            self.parts.append("\n• ")
        elif tag in _BLOCKS:
            self.parts.append("\n")
        elif tag in ("td", "th"):
            self.parts.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in _HIDDEN:
            self._hidden = False
        elif tag in _BLOCKS and tag != "li":  # The next item starts its own line.
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._hidden:
            self.parts.append(re.sub(r"\s+", " ", data))


def html_to_text(markup: str) -> str:
    """The visible text, with line breaks and bullets kept. The result is text, never HTML."""
    parser = _TextExtractor()
    parser.feed(markup)
    parser.close()
    lines = (line.strip() for line in "".join(parser.parts).split("\n"))
    text = "\n".join(lines)
    # "<li><p>text" puts the bullet and its text on separate lines.
    text = re.sub(r"•\s+", "• ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()
