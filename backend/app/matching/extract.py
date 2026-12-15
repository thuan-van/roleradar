"""Finds known skills in free text."""

import re
from dataclasses import dataclass

from app.matching.skills import SKILLS, SKILLS_BY_NAME, Skill


@dataclass(frozen=True)
class Mention:
    skill: str
    start: int
    end: int


@dataclass(frozen=True)
class _Candidate(Mention):
    certain: bool  # Counts on its own.
    as_written: bool  # Has the expected capitalization, such as "Go" rather than "go".


# Text between two mentions that makes them neighbors in a list: "Python, Go", "C/C++", "Go and
# Rust", or one skill per line. Words other than "and"/"or" break the list.
_LIST_GAP = re.compile(
    r"[\s,/|•·;:&()\[\]*–-]*(?:(?:and/or|and|or)\b)?[\s,/|•·;:&()\[\]*–-]*", re.IGNORECASE
)
_MAX_GAP = 12

# "experience in Go", "written in C", "proficient with R".
_CUE = re.compile(
    r"(?:\b(?:experience|proficiency|proficient|fluency|fluent|knowledge|skills?|expertise|"
    r"programming|coding|code|written|writing|developing|building|built|background)\s+"
    r"(?:in|with|of|using)|\blanguages?(?:\s+(?:like|such as|including))?\s*:?)\s+$",
    re.IGNORECASE,
)


def _pattern(alias: str) -> str:
    return re.escape(alias).replace(r"\ ", r"[\s-]+")


def _compile(aliases: dict[str, str], *, strict: bool, flags: int = 0) -> re.Pattern[str]:
    """One pattern for all aliases. The longest are tried first, so "React Native" beats "React"."""
    # The lookahead also skips links: "github.com/ada" isn't a skill.
    names = "|".join(_pattern(alias) for alias in sorted(aliases, key=len, reverse=True))
    if strict:  # Also rules out "R&D", "C-level", "Go-to-market", "D.C." and "Go's".
        return re.compile(rf"(?<![\w.&'’-])(?:{names})(?![\w+#&'’-]|\.\w)", flags)
    return re.compile(rf"(?<!\w)(?:{names})(?![\w+#]|\.(?:com|org|net|io|dev)\b)", flags)


def _key(text: str) -> str:
    return re.sub(r"[\s-]+", " ", text)


def _index(aliases_of: str, *, lower: bool = False) -> dict[str, str]:
    return {
        (alias.lower() if lower else alias): skill.name
        for skill in SKILLS
        for alias in getattr(skill, aliases_of)
    }


_ANY_CASE = _index("aliases", lower=True)
_CASED = _index("cased")
_AMBIGUOUS = _index("ambiguous")
# A lowercase "go" or "spark" still counts inside a list of skills.
_LOWERCASE = {
    alias.lower(): name
    for alias, name in (_CASED | _AMBIGUOUS).items()
    if alias.lower() not in _CASED and alias.lower() not in _ANY_CASE
}

_PASSES = [
    # (pattern, lookup, certain, as_written), most trustworthy first.
    (
        _compile(_ANY_CASE, strict=False, flags=re.IGNORECASE),
        {_key(alias): name for alias, name in _ANY_CASE.items()},
        True,
        True,
    ),
    (_compile(_CASED, strict=True), _CASED, True, True),
    (_compile(_AMBIGUOUS, strict=True), _AMBIGUOUS, False, True),
    (_compile(_LOWERCASE, strict=True), _LOWERCASE, False, False),
]


def _is_ordinary_word(skill: Skill, text: str, end: int) -> bool:
    if not skill.not_before:
        return False
    following = re.match(r"\s+([A-Za-z]+)", text[end : end + 30])
    return bool(following) and following[1].lower() in skill.not_before


def _candidates(text: str) -> list[_Candidate]:
    found: list[_Candidate] = []
    taken = bytearray(len(text))
    for pattern, lookup, certain, as_written in _PASSES:
        for match in pattern.finditer(text):
            start, end = match.span()
            if any(taken[start:end]):
                continue
            key = match[0] if match[0] in lookup else _key(match[0].lower())
            name = lookup[key]
            if _is_ordinary_word(SKILLS_BY_NAME[name], text, end):
                continue
            taken[start:end] = b"\x01" * (end - start)
            found.append(_Candidate(name, start, end, certain, as_written))
    return sorted(found, key=lambda candidate: candidate.start)


def is_list_gap(gap: str) -> bool:
    return 0 < len(gap) <= _MAX_GAP and _LIST_GAP.fullmatch(gap) is not None


def find_skills(text: str) -> list[list[Mention]]:
    """Skill mentions in order, grouped into lists of neighbors ("Python, Go or Java")."""
    runs: list[list[_Candidate]] = []
    for candidate in _candidates(text):
        if runs and is_list_gap(text[runs[-1][-1].end : candidate.start]):
            runs[-1].append(candidate)
        else:
            runs.append([candidate])

    confirmed: list[list[Mention]] = []
    for run in runs:
        as_written = {candidate.skill for candidate in run if candidate.as_written}
        before = text[max(0, run[0].start - 60) : run[0].start]
        if (
            any(candidate.certain for candidate in run)
            or len(as_written) >= 2
            or (run[0].as_written and _CUE.search(before))
        ):
            confirmed.append([Mention(c.skill, c.start, c.end) for c in run])
    return confirmed


def skill_names(text: str) -> set[str]:
    return {mention.skill for run in find_skills(text) for mention in run}


def with_implied(names: set[str]) -> dict[str, str]:
    """Every skill covered by `names`, mapped to the one that covers it (itself if named)."""
    covered = {name: name for name in names}
    queue = sorted(names)
    while queue:
        name = queue.pop(0)
        for implied in SKILLS_BY_NAME[name].implies:
            if implied not in covered:
                covered[implied] = covered[name]
                queue.append(implied)
    return covered
