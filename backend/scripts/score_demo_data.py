"""Scores the demo data with the real scorer, for `pnpm db:seed`. Run from backend/:

    python scripts/score_demo_data.py

Run it after changing frontend/scripts/seed/demo.json, SCORING_VERSION or the checks on
suggestions. tests/test_demo_data.py fails while scores.json is out of date. See ADR-015.
"""

import json
from pathlib import Path
from typing import Any

from app.api.match import MatchResponse
from app.boards.language import is_english
from app.boards.region import is_in_us
from app.matching.score import SCORING_VERSION, NoSkillsError, prepare_resume, score_prepared
from app.matching.seniority import find_seniority, is_engineering_title
from app.resumes.extract import clean_text
from app.suggestions.grounding import Draft, keep_grounded, remove_contact_details
from app.suggestions.prompt import PROMPT_VERSION

FOLDER = Path(__file__).resolve().parents[2] / "frontend" / "scripts" / "seed"
DEMO = FOLDER / "demo.json"
SCORES = FOLDER / "scores.json"


def score_demo(demo: dict[str, Any]) -> dict[str, Any]:
    resume_text = clean_text("\n".join(demo["resume"]["text"]))
    resume = prepare_resume(resume_text)
    results: dict[str, MatchResponse | None] = {}
    postings = {}
    for job in demo["jobs"]:
        description = clean_text("\n".join(job["description"]))
        postings[job["key"]] = {
            "seniority": find_seniority(job["title"], description),
            "is_engineering": is_engineering_title(job["title"]),
            "is_us": is_in_us(job["location"]),
            "is_english": is_english(description),
        }
        try:
            result = score_prepared(resume, description, job["title"])
        except NoSkillsError:
            results[job["key"]] = None
        else:
            results[job["key"]] = MatchResponse.model_validate(result)

    reports = {}
    for report in demo["reports"]:
        result = results[report["job"]]
        if result is None:
            raise ValueError(f"{report['job']} has no skills, so it can't have a report")
        reports[report["key"]] = result.model_dump(
            mode="json", exclude={"score", "scoring_version"}
        )

    # The same checks as a suggestion from the LLM.
    target = reports[demo["suggestions"]["report"]]
    suggestions = keep_grounded(
        [Draft(**draft) for draft in demo["suggestions"]["drafts"]],
        remove_contact_details(resume_text),
        {item["matched_by"] for item in target["matched_skills"]},
        [*target["matched_keywords"], *target["missing_keywords"]],
    )
    return {
        "scoring_version": SCORING_VERSION,
        "prompt_version": PROMPT_VERSION,
        "postings": postings,
        "jobs": {
            key: result
            and {
                "score": result.score,
                "few_skills": result.few_skills,
                "missing_skills": [" or ".join(item.any_of) for item in result.missing_skills],
            }
            for key, result in results.items()
        },
        "breakdowns": reports,
        "suggestions": [
            {"source": s.source, "suggestion": s.suggestion, "skills": s.skills}
            for s in suggestions
        ],
    }


def main() -> None:
    scores = score_demo(json.loads(DEMO.read_text(encoding="utf-8")))
    SCORES.write_text(json.dumps(scores, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Scored {len(scores['jobs'])} postings into {SCORES}")


if __name__ == "__main__":
    main()
