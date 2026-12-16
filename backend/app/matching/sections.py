"""Finds the optional ("nice to have") parts of a job description."""

import re

from app.matching.extract import find_skills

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


def preferred_spans(text: str) -> list[tuple[int, int]]:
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
