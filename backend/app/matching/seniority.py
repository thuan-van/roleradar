"""Tells what level a posting is for, whether it's an engineering job, and who is early-career.

Rules only, with no clock, so the same text always gives the same answer. Changing anything here
changes scores, so bump SCORING_VERSION in score.py. See DECISIONS.md, ADR-016.
"""

import re
from enum import StrEnum

from app.matching.sections import preferred_spans


class Seniority(StrEnum):
    """Keep in sync with job_seniority in frontend/src/db/schema.ts."""

    INTERN = "intern"
    ENTRY = "entry"  # New grad, entry-level, junior.
    MID = "mid"
    SENIOR = "senior"  # Senior, staff and above, and managers.


def _words(pattern: str) -> re.Pattern[str]:
    return re.compile(rf"\b(?:{pattern})\b", re.IGNORECASE)


# --- Engineering or not -----------------------------------------------------------------------

# "Software Engineer, Payments (Remote) - London". A hyphen inside a word doesn't separate.
_SEPARATOR = re.compile(r"[,()\[\]|:;–—]|\s-+\s|-\s")  # noqa: RUF001

# Jobs that work with customers or engineers rather than as one, even with "engineer" in the name.
_OTHER_WORK = _words(
    r"sales|pre-?sales|solutions?|customer|support|accounts?|field|partner(?:ship)?s?|success|"
    r"escalations?|implementation|integrations?|marketing|gtm|recruit(?:er|ing|ment)|sourcer|"
    r"talent|consult(?:ant|ing)|advocate|evangelist|relations|writer|curriculum|enablement|"
    r"designer|assistant|coordinator|counsel|legal|business|facilities|process|"
    r"(?:product|program|project) (?:manage(?:r|ment)|lead|marketing)"
)
_ENGINEERING = _words(
    r"engineer(?:s|ing)?|programmers?|sre|sdet|swe|devops|member of technical staff|"
    r"developers?(?! (?:platform|gtm|products?|experiences?|tools|tooling|productivity))|"
    r"(?:data|applied|research|machine learning|ml|ai) scien(?:tists?|ce)|data analysts?|"
    r"software architect"
)


def is_engineering_title(title: str) -> bool:
    """Whether a title names engineering work. The first part that says anything decides:
    "Software Engineer, Sales Tools" is engineering, and "Manager, Field Engineering" isn't."""
    for part in _SEPARATOR.split(title):
        if _OTHER_WORK.search(part):
            return False
        if _ENGINEERING.search(part):
            return True
    return False


# --- Level ------------------------------------------------------------------------------------

_JOB = r"(?:engineer|developer|programmer|scientist|analyst)"
# In order: "Senior Associate Intern" is for interns. "Engineer I/O" isn't level one.
_TITLES = [
    (
        Seniority.INTERN,
        _words(r"interns?|internships?|co-?ops?|apprentice(?:ship)?s?|working student"),
    ),
    (
        Seniority.ENTRY,
        _words(
            r"new[\s-]?grad(?:uate)?s?|graduates?|entry[\s-]level|early[\s-]career|junior|jr|"
            r"(?<!senior )(?<!sr )(?<!sr\. )associate"
            r"(?! (?:director|manager|lead|principal|general|vice)\b)|"
            rf"{_JOB} (?:i|1)(?!/)"
        ),
    ),
    (
        Seniority.SENIOR,
        _words(
            r"senior|sr|staff|principal|distinguished|lead|head|director|manager|vp|"
            rf"vice president|chief|fellow|architect|{_JOB} (?:iv|v|vi|[4-6])"
        ),
    ),
    (Seniority.MID, _words(rf"mid[\s-]?level|intermediate|{_JOB} (?:iii?|[23])")),
]
# A job title at some companies, at any level.
_TECHNICAL_STAFF = _words("member of technical staff")

# "5+ years", "2–12+ years", "3 to 5 yrs". The first number is the least they accept.
_YEARS = re.compile(
    r"(?<![\w.])(\d{1,2})\s?\+?(?:\s?(?:-|–|—|to)\s?\d{1,2}\s?\+?)?\s?(?:years?|yrs?)\b",  # noqa: RUF001
    re.IGNORECASE,
)
_ABOUT_WORK = re.compile(r"experience|background|working|building|develop", re.IGNORECASE)
_MAX_YEARS = 20  # More is about the company: "for over 30 years".
_ENTRY_YEARS = 1
_MID_YEARS = 4


def _required_years(description: str) -> int | None:
    """The most years a description insists on, leaving out what is only nice to have."""
    found: list[tuple[int, int]] = []
    offset = 0
    for line in description.splitlines(keepends=True):
        match = _YEARS.search(line)
        if match and int(match[1]) <= _MAX_YEARS and _ABOUT_WORK.search(line):
            found.append((int(match[1]), offset + match.start()))
        offset += len(line)
    if not found:
        return None
    optional = preferred_spans(description)
    required = [
        years for years, start in found if not any(low <= start < high for low, high in optional)
    ]
    return max(required, default=None)


def find_seniority(title: str, description: str) -> Seniority:
    """The title decides if it names a level, then the years asked for. Otherwise it's mid."""
    plain = _TECHNICAL_STAFF.sub(" ", title)
    for seniority, pattern in _TITLES:
        if pattern.search(plain):
            return seniority
    years = _required_years(description)
    if years is None:
        return Seniority.MID
    if years <= _ENTRY_YEARS:
        return Seniority.ENTRY
    return Seniority.MID if years <= _MID_YEARS else Seniority.SENIOR


# --- Resumes ----------------------------------------------------------------------------------

_STUDENT = re.compile(
    r"\b(?:expected|anticipated)\b[^\n]{0,40}\b20\d\d\b|\b20\d\d\b[^\n]{0,20}\b(?:expected|"
    r"anticipated)\b|\bnew[\s-]?grad(?:uate)?\b|\bintern(?:ship)?s?\b",
    re.IGNORECASE,
)
_SENIOR_JOB = re.compile(
    r"\b(?:senior|sr\.?|staff|principal|lead) (?:[\w/-]+ ){0,2}(?:engineer|developer|programmer|"
    r"architect|scientist)\b",
    re.IGNORECASE,
)
_YEAR = re.compile(r"\b(?:19|20)\d\d\b")
_DEGREE = re.compile(
    r"\b(?:university|college|bachelor|master|graduat(?:ed|ion)|b\.?s\.?c?|b\.?a|m\.?s\.?c?)\b",
    re.IGNORECASE,
)
_EXPERIENCED_YEARS = 3


def is_early_career(resume: str) -> bool:
    """True only if the resume looks like a student's or new graduate's. In doubt it's False, so
    nobody is marked down for a guess."""
    if _SENIOR_JOB.search(resume):
        return False
    for line in resume.splitlines():
        years = _YEARS.search(line)
        if years and int(years[1]) >= _EXPERIENCED_YEARS and "experience" in line.lower():
            return False
    if _STUDENT.search(resume):
        return True
    # A recent degree, judged by the latest year in the resume rather than today's date.
    years_named = [int(year) for year in _YEAR.findall(resume)]
    graduated = [
        int(year)
        for line in resume.splitlines()
        if _DEGREE.search(line)
        for year in _YEAR.findall(line)
    ]
    return bool(graduated) and max(graduated) >= max(years_named) - 1
