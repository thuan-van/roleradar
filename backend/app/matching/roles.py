"""Recognizes the kind of engineering role, and whether a resume fits it."""

import re
from enum import StrEnum

from app.matching.skills import SKILLS_BY_NAME, Category


class Role(StrEnum):
    """Keep in sync with ROLE_LABELS in frontend/src/lib/matching/report.ts."""

    FULL_STACK = "full_stack"
    BACKEND = "backend"
    FRONTEND = "frontend"
    MOBILE = "mobile"
    DATA = "data"
    ML = "ml"
    INFRASTRUCTURE = "infrastructure"
    SECURITY = "security"
    EMBEDDED = "embedded"
    QA = "qa"


_PHRASES = {
    Role.FULL_STACK: r"full[\s-]?stack",
    Role.BACKEND: r"back[\s-]?end|server[\s-]side|api (?:engineer|developer)",
    Role.FRONTEND: r"front[\s-]?end|ui (?:engineer|developer)|web developer",
    Role.MOBILE: r"mobile|(?:ios|android) (?:engineer|developer|app)",
    Role.DATA: r"data (?:engineer(?:ing)?|analyst|analytics|platform|warehouse)|analytics engineer",
    Role.ML: r"machine learning|ml (?:engineer|engineering)|ai (?:engineer|engineering)|"
    r"data scien(?:ce|tist)|deep learning",
    Role.INFRASTRUCTURE: r"dev[\s-]?ops|site reliability|sre|infrastructure|"
    r"(?:platform|cloud) engineer(?:ing)?",
    Role.SECURITY: r"security (?:engineer(?:ing)?|analyst)|(?:application|information) security|"
    r"cyber[\s-]?security",
    Role.EMBEDDED: r"embedded|firmware",
    Role.QA: r"qa|sdet|quality assurance|test (?:engineer(?:ing)?|automation)",
}
_PATTERNS = {
    role: re.compile(rf"(?<!\w)(?:{phrases})(?!\w)", re.IGNORECASE)
    for role, phrases in _PHRASES.items()
}

# Resumes rarely say "backend", so enough skills of the right kind also count.
_CATEGORIES = {
    Role.BACKEND: {Category.BACKEND, Category.DATABASE},
    Role.FRONTEND: {Category.FRONTEND},
    Role.MOBILE: {Category.MOBILE},
    Role.DATA: {Category.DATA},
    Role.ML: {Category.ML},
    Role.INFRASTRUCTURE: {Category.INFRA},
    Role.SECURITY: {Category.SECURITY},
    Role.EMBEDDED: {Category.EMBEDDED},
    Role.QA: {Category.TESTING},
}
_ENOUGH_SKILLS = 2


def find_roles(text: str, *, strongest_only: bool = False) -> list[Role]:
    counts = {role: len(pattern.findall(text)) for role, pattern in _PATTERNS.items()}
    roles = [role for role, count in counts.items() if count]
    if strongest_only and roles:
        # Ties go to the order in Role, so the result never depends on chance.
        return [max(roles, key=lambda role: counts[role])]
    return roles


def role_alignment(role: Role, resume_text: str, covered: dict[str, str]) -> float:
    """1 if the resume fits the role, 0 if not, or halfway for one side of full-stack."""
    if _PATTERNS[role].search(resume_text):
        return 1
    if role is Role.FULL_STACK:
        sides = (Role.BACKEND, Role.FRONTEND)
        return sum(role_alignment(side, resume_text, covered) for side in sides) / 2
    if role in (Role.BACKEND, Role.FRONTEND) and _PATTERNS[Role.FULL_STACK].search(resume_text):
        return 1
    categories = _CATEGORIES[role]
    skills = [name for name in covered if SKILLS_BY_NAME[name].category in categories]
    return 1 if len(skills) >= _ENOUGH_SKILLS else 0
