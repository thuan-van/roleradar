"""Checks that a suggested bullet says nothing its source in the resume doesn't.

The prompt asks the model not to invent anything, but a prompt is a request, not a guarantee.
These checks are the guarantee. They compare a suggestion with the passage it rewrites, not the
whole resume: "used Docker" is false on a project that didn't use it, even if another one did.

They are deliberately strict, so some honest suggestions are dropped too. They can't judge meaning:
"helped build" becoming "built" passes, which is why the user sees the original next to it.
"""

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass

from app.matching.extract import skill_names, with_implied
from app.matching.words import stem

MAX_SUGGESTIONS = 3
MIN_SOURCE_CHARACTERS = 20
MAX_SOURCE_CHARACTERS = 400
MIN_CHARACTERS = 20
MAX_CHARACTERS = 300

REDACTED = "[removed]"

_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,4}")
_LINK = re.compile(
    r"(?:https?://|www\.)\S+"
    # Lowercase only, and fewer bare endings, so that ASP.NET and socket.io survive.
    r"|(?<![\w@.-])(?:[a-z0-9-]{1,63}\.){1,4}"
    r"(?:(?:com|org|dev|me|edu)\b(?:/\S*)?|(?:net|io|ai|app|co)/\S*)"
)
_PHONE = re.compile(r"(?<![\w.])\+?\(?\d[\d ().-]{8,18}\d(?!\w)")
_YEAR = re.compile(r"(?<!\d)(?:19|20)\d\d(?!\d)")


@dataclass(frozen=True)
class Draft:
    """What the model wrote."""

    source: str
    suggestion: str


@dataclass(frozen=True)
class Suggestion:
    source: str
    suggestion: str
    skills: list[str]  # Requested by the job and named in the suggestion.


def remove_contact_details(text: str) -> str:
    """Replace emails, links and phone numbers, which the model has no use for."""

    def phone(match: re.Match[str]) -> str:
        digits = sum(character.isdigit() for character in match[0])
        is_date_range = len(_YEAR.findall(match[0])) >= 2
        return REDACTED if 10 <= digits <= 15 and not is_date_range else match[0]

    return _PHONE.sub(phone, _LINK.sub(REDACTED, _EMAIL.sub(REDACTED, text)))


# --- Finding the source -----------------------------------------------------------------------

_BULLET_MARK = r"[-–*•●▪◦‣·]"
_NEW_ITEM = re.compile(rf"\n[ \t]*(?:\n|{_BULLET_MARK}[ \t])|[•●▪◦‣]")


def _one_line(text: str) -> str:
    return " ".join(re.sub(rf"^\s*{_BULLET_MARK}\s+", "", text).split())


def find_source(quote: str, resume: str) -> str | None:
    """The quoted passage if it's really in the resume and is a single item, else None."""
    quote = _one_line(quote)
    if not MIN_SOURCE_CHARACTERS <= len(quote) <= MAX_SOURCE_CHARACTERS or REDACTED in quote:
        return None
    # Line breaks from the PDF are ignored. Cutting a word short ("Java" from "JavaScript") isn't.
    words = r"\s+".join(re.escape(word) for word in quote.split())
    match = re.search(rf"(?<![\w]){words}(?![\w+#])", resume)
    # A quote spanning several bullets would let a fact move from one project to another.
    return quote if match and not _NEW_ITEM.search(match[0]) else None


# --- Checking claims --------------------------------------------------------------------------

_NUMBER = re.compile(
    r"(?<![\w.])(?P<money>[$€£])?(?P<value>\d[\d,]*(?:\.\d+)?)"
    r"\s?(?P<scale>[kKmMbB](?![\w]))?\s?(?P<unit>%|percent\b|[xX×](?!\w))?(?P<more>\+)?"
)
_SCALES = {"k": 1_000, "m": 1_000_000, "b": 1_000_000_000}
_NUMBER_WORDS = {
    "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}  # fmt: skip
# Amounts with no exact value. The source must use the same one.
_AMOUNT = re.compile(
    r"\b(?:dozen|hundred|thousand|million|billion|half|halv|twice|doubl|tripl|quadrupl|tenfold)",
    re.IGNORECASE,
)

# Claims models like to add. One is allowed only if the source has some word from its group.
_CLAIMS = [
    re.compile(rf"\b(?:{words})", re.IGNORECASE)
    for words in (
        r"led\b|lead(?:s|ing|er|ership)?\b|head(?:ed|ing)\b|spearhead|direct(?:ed|ing)\b|"
        r"manag(?:ed|ing|er|ement)\b|oversaw|overs(?:ee|aw)|supervis",
        r"mentor|coach|tutor|taught|train(?:ed|ing) (?:new|junior|team|staff|intern)",
        r"own(?:ed|ing|ership)\b|sole(?:ly)?\b|single-?handed|independently",
        r"architect|design",
        r"improv|enhanc|boost|increas|grew|rais(?:ed|ing)\b|reduc|cut(?:ting)?\b|decreas|lower|"
        r"minimi[sz]|maximi[sz]|sav(?:ed|ing)|accelerat|fast|speed|sped|optimi[sz]|streamlin",
        r"scal(?:ab|ed|ing|e)",
        r"production|deploy|ship(?:ped|ping)|launch|releas",
        r"expert|advanced|extensive|senior|principal|award|patent",
    )
]

_TOKEN = re.compile(r"[^\W_](?:[\w+#./&'’-]*[\w+#])?")


def _numbers(text: str) -> set[tuple[float, str, bool]]:
    """Each number as (value, kind, "or more"), so 40% isn't 40 and 10k is 10,000."""
    found: set[tuple[float, str, bool]] = set()
    for match in _NUMBER.finditer(text):
        value = float(match["value"].replace(",", "")) * _SCALES.get(
            (match["scale"] or "").lower(), 1
        )
        unit = (match["unit"] or "").lower()
        kind = match["money"] or {"percent": "%", "×": "x"}.get(unit, unit)
        found.add((value, kind, match["more"] is not None))
    for word in re.findall(r"[a-z]+", text.lower()):
        if word in _NUMBER_WORDS:
            found.add((_NUMBER_WORDS[word], "", False))
    return found


def _invents_number(suggestion: str, source: str) -> bool:
    known = _numbers(source)
    known |= {(value, kind, False) for value, kind, _ in known}
    amounts = {match[0].lower() for match in _AMOUNT.finditer(source)}
    return not _numbers(suggestion) <= known or any(
        match[0].lower() not in amounts for match in _AMOUNT.finditer(suggestion)
    )


def _invents_name(suggestion: str, source: str) -> bool:
    """Whether it has a name or acronym, such as "Fortnite" or "gRPC", missing from the source."""
    known = {token.lower() for token in _TOKEN.findall(source)}
    known |= {part for token in known for part in re.split(r"[/&'’-]", token)}
    for position, token in enumerate(_TOKEN.findall(suggestion)):
        for part in re.split(r"[/&-]|['’]s\b", token):
            looks_like_name = any(c.isupper() for c in (part[1:] if position == 0 else part))
            mixed = any(c.isdigit() for c in part) and any(c.isalpha() for c in part)
            is_number = re.fullmatch(r"[\d.]+[kKmMbBxX]?", part)  # Checked separately.
            if is_number or not (looks_like_name or mixed) or part.lower() in known:
                continue
            # "PostgreSQL" for "Postgres" is the same skill, which _invents_skill has checked.
            if not skill_names(f"Skills: {part}, Python") - {"Python"} and part != "Python":
                return True
    return False


def _invents_skill(suggestion: str, source: str) -> bool:
    return not skill_names(suggestion) <= with_implied(skill_names(source)).keys()


def _invents_claim(suggestion: str, source: str) -> bool:
    return any(claim.search(suggestion) and not claim.search(source) for claim in _CLAIMS)


def _borrows_keyword(suggestion: str, source: str, keywords: Iterable[str]) -> bool:
    """Whether a word from the job ad was slipped into a bullet that never mentioned it."""

    def stems(text: str) -> set[str]:
        return {stem(word) for word in re.findall(r"[^\W\d_]+", text)}

    return bool({stem(word) for word in keywords} & stems(suggestion) - stems(source))


def _is_plain(suggestion: str) -> bool:
    return (
        MIN_CHARACTERS <= len(suggestion) <= MAX_CHARACTERS
        and not any(unicodedata.category(character)[0] == "C" for character in suggestion)
        and not re.search(r"://|www\.|@|`|\*\*|\]\(|<[/a-z!]", suggestion, re.IGNORECASE)
        and REDACTED not in suggestion
    )


def _same_words(a: str, b: str) -> bool:
    return re.findall(r"\w+", a.lower()) == re.findall(r"\w+", b.lower())


def is_grounded(suggestion: str, source: str, keywords: Iterable[str] = ()) -> bool:
    return not (
        _invents_number(suggestion, source)
        or _invents_skill(suggestion, source)
        or _invents_name(suggestion, source)
        or _invents_claim(suggestion, source)
        or _borrows_keyword(suggestion, source, keywords)
    )


def keep_grounded(
    drafts: Iterable[Draft], resume: str, job_skills: Iterable[str], keywords: Iterable[str]
) -> list[Suggestion]:
    """The first few drafts that pass every check. `resume` is the text the model was given."""
    wanted = set(job_skills)
    keywords = list(keywords)
    kept: list[Suggestion] = []
    for draft in drafts:
        source = find_source(draft.source, resume)
        # Stripped of spaces only at the ends: a line break inside is a reason to refuse it.
        suggestion = re.sub(rf"^{_BULLET_MARK}\s+", "", draft.suggestion.strip())
        if (
            source is None
            or any(source == other.source for other in kept)
            or not _is_plain(suggestion)
            or _same_words(suggestion, source)
            or not is_grounded(suggestion, source, keywords)
        ):
            continue
        skills = sorted(with_implied(skill_names(suggestion)).keys() & wanted)
        kept.append(Suggestion(source, suggestion, skills))
        if len(kept) == MAX_SUGGESTIONS:
            break
    return kept
