"""Deterministic resume-to-job scoring. No LLM, clock or randomness: same input, same result."""

import re
from dataclasses import dataclass

from app.matching.extract import Mention, find_skills, skill_names, with_implied
from app.matching.roles import Role, find_roles, role_alignment
from app.matching.words import frequent_terms, stem, stems

# Stored with every report. Bump it whenever a change here or in the skill data can change a score.
SCORING_VERSION = "1"

SKILLS_WEIGHT = 70
KEYWORDS_WEIGHT = 20
ROLE_WEIGHT = 10

PREFERRED_WEIGHT = 0.5
FEW_SKILLS = 2
MIN_KEYWORDS = 3


class NoSkillsError(Exception):
    """The job description has no recognizable skills, so any score would be meaningless."""


@dataclass(frozen=True)
class Requirement:
    any_of: tuple[str, ...]  # Several names mean any one of them is enough.
    preferred: bool
    matched_by: str | None = None  # The resume skill that meets it.


@dataclass(frozen=True)
class Component:
    """One part of the score. `weight` is 0 when this part couldn't be judged."""

    points: float
    weight: float


@dataclass(frozen=True)
class MatchResult:
    score: int
    skills: Component
    keywords: Component
    role: Component
    matched_skills: list[Requirement]
    missing_skills: list[Requirement]
    matched_keywords: list[str]
    missing_keywords: list[str]
    job_roles: list[Role]
    few_skills: bool


_PREFERRED = re.compile(
    r"\b(?:nice[\s-]to[\s-]haves?|good to have|preferred|preferably|bonus|desired|desirable|"
    r"(?:is|are|as) a (?:big |huge |strong )?plus|a plus|pluses|extra credit|ideally)\b",
    re.IGNORECASE,
)
_HEADING = re.compile(
    r"\b(?:requirements?|required|qualifications?|responsibilities|about|minimum|basic|must|"
    r"benefits|skills|what you|who you|you have|you will|you'll|the role|we offer|perks)\b",
    re.IGNORECASE,
)
_MAX_HEADING = 60
_BULLET = re.compile(r"\s*(?:[-•·–]|\*(?!\*)|\d+[.)])\s*")
_SENTENCE = re.compile(r"[^\n.;!?]*(?:[.;!?](?!\s)[^\n.;!?]*)*(?:[.;!?]|\n|$)")

_ONE_OF = re.compile(
    r"\b(?:one or more|one|any|either)(?: of)?(?: (?:the following|these|our|your))?"
    r"(?: (?:(?:programming|modern|major|common) )?(?:languages?|frameworks?|technologies|tools))?"
    r"[\s:(]*$"
    r"|\b(?:such as|like|e\.g\.,?|for example,?)[\s:(]*$",
    re.IGNORECASE,
)


def _preferred_spans(text: str) -> list[tuple[int, int]]:
    """Parts of a job description that describe optional skills."""
    spans: list[tuple[int, int]] = []
    in_preferred_section = False
    offset = 0
    for line in text.splitlines(keepends=True):
        content = line.strip(" \t\n*#-•:")
        is_heading = (
            0 < len(content) <= _MAX_HEADING
            and not _BULLET.match(line)
            and not find_skills(content)
            and (line.rstrip().endswith(":") or len(content.split()) <= 6)
        )
        if is_heading and _PREFERRED.search(content):
            in_preferred_section = True
        elif is_heading and (line.rstrip().endswith(":") or _HEADING.search(content)):
            in_preferred_section = False

        if in_preferred_section:
            spans.append((offset, offset + len(line)))
        else:
            spans += [
                (offset + sentence.start(), offset + sentence.end())
                for sentence in _SENTENCE.finditer(line)
                if _PREFERRED.search(sentence[0])
            ]
        offset += len(line)
    return spans


def _split_alternatives(text: str, run: list[Mention]) -> list[tuple[tuple[str, ...], int]]:
    """Split a list of neighboring skills into requirements, keeping either/or lists together.

    Returns each requirement's skills and where it starts.
    """
    # After "one of", only the end of the line ends the list.
    one_of = _ONE_OF.search(text[max(0, run[0].start - 60) : run[0].start]) is not None

    segments = [([run[0]], one_of)]
    for previous, current in zip(run, run[1:], strict=False):
        gap = text[previous.end : current.start].lower()
        has_or = re.search(r"\bor\b", gap) is not None
        new_line = "\n" in gap and not has_or
        if new_line or (not one_of and not has_or and re.search(r"\band\b|[;&:•|]", gap)):
            segments.append(([current], False))
            one_of = False
        else:
            members, either = segments[-1]
            segments[-1] = ([*members, current], either or has_or)

    requirements: list[tuple[tuple[str, ...], int]] = []
    for members, either in segments:
        if either:
            names = tuple(dict.fromkeys(mention.skill for mention in members))
            requirements.append((names, members[0].start))
        else:
            requirements += [((mention.skill,), mention.start) for mention in members]
    return requirements


def find_requirements(job_description: str) -> list[Requirement]:
    preferred_spans = _preferred_spans(job_description)
    # Alternatives -> preferred. Mentioned as required anywhere means required.
    found: dict[frozenset[str], tuple[tuple[str, ...], bool]] = {}
    for run in find_skills(job_description):
        for any_of, start in _split_alternatives(job_description, run):
            preferred = any(low <= start < high for low, high in preferred_spans)
            key = frozenset(any_of)
            first, was_preferred = found.get(key, (any_of, True))
            found[key] = (first, was_preferred and preferred)

    singles = {
        name
        for any_of, preferred in found.values()
        if len(any_of) == 1 and not preferred
        for name in any_of
    }
    return [
        Requirement(any_of, preferred)
        for any_of, preferred in found.values()
        # "Languages such as Python or Java" adds nothing if Python is also required by itself.
        if len(any_of) == 1 or not singles.intersection(any_of)
    ]


def _meet(requirement: Requirement, covered: dict[str, str]) -> Requirement:
    # Prefer a skill the resume names outright over one it only implies.
    options = sorted(
        (name for name in requirement.any_of if name in covered),
        key=lambda name: covered[name] != name,
    )
    if not options:
        return requirement
    return Requirement(requirement.any_of, requirement.preferred, covered[options[0]])


@dataclass(frozen=True)
class PreparedResume:
    """What scoring needs from a resume, worked out once however many jobs it's scored against."""

    text: str
    covered: dict[str, str]
    stems: set[str]


def prepare_resume(text: str) -> PreparedResume:
    return PreparedResume(text, with_implied(skill_names(text)), stems(text))


def score_match(resume_text: str, job_description: str, job_title: str | None) -> MatchResult:
    return score_prepared(prepare_resume(resume_text), job_description, job_title)


def score_prepared(
    resume: PreparedResume, job_description: str, job_title: str | None
) -> MatchResult:
    requirements = find_requirements(job_description)
    if not requirements:
        raise NoSkillsError

    checked = [_meet(requirement, resume.covered) for requirement in requirements]
    matched = [requirement for requirement in checked if requirement.matched_by]
    missing = [requirement for requirement in checked if not requirement.matched_by]

    def weight(items: list[Requirement]) -> float:
        return sum(PREFERRED_WEIGHT if item.preferred else 1 for item in items)

    ratios = {SKILLS_WEIGHT: weight(matched) / weight(checked)}

    terms = frequent_terms(job_description, exclude=find_skills(job_description))
    if len(terms) < MIN_KEYWORDS:
        terms = []
    matched_keywords = [term for term in terms if stem(term) in resume.stems]
    if terms:
        ratios[KEYWORDS_WEIGHT] = len(matched_keywords) / len(terms)

    roles = find_roles(job_title or "") or find_roles(job_description, strongest_only=True)
    if roles:
        ratios[ROLE_WEIGHT] = max(
            role_alignment(role, resume.text, resume.covered) for role in roles
        )

    # Parts that can't be judged give their weight to the others, in proportion.
    total_weight = sum(ratios)

    def component(base_weight: int) -> Component:
        if base_weight not in ratios:
            return Component(points=0, weight=0)
        share = 100 * base_weight / total_weight
        return Component(points=round(ratios[base_weight] * share, 1), weight=round(share, 1))

    exact = sum(base * ratio for base, ratio in ratios.items()) * 100 / total_weight
    return MatchResult(
        score=int(exact + 0.5),
        skills=component(SKILLS_WEIGHT),
        keywords=component(KEYWORDS_WEIGHT),
        role=component(ROLE_WEIGHT),
        matched_skills=matched,
        missing_skills=missing,
        matched_keywords=matched_keywords,
        missing_keywords=[term for term in terms if term not in matched_keywords],
        job_roles=roles,
        few_skills=len(requirements) <= FEW_SKILLS,
    )
