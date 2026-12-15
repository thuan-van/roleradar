from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.matching.roles import Role
from app.matching.score import SCORING_VERSION, NoSkillsError, score_match
from app.resumes.extract import MAX_CHARACTERS as MAX_RESUME_CHARACTERS
from app.resumes.extract import clean_text
from app.security import get_current_user

router = APIRouter(prefix="/api/v1", tags=["matching"], dependencies=[Depends(get_current_user)])

# Keep in sync with frontend/src/lib/matching/input.ts.
MIN_DESCRIPTION_CHARACTERS = 100
MAX_DESCRIPTION_CHARACTERS = 20_000
MAX_TITLE_CHARACTERS = 200


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class MatchRequest(StrictModel):
    resume_text: Annotated[str, Field(min_length=1, max_length=MAX_RESUME_CHARACTERS)]
    job_description: Annotated[
        str, Field(min_length=MIN_DESCRIPTION_CHARACTERS, max_length=MAX_DESCRIPTION_CHARACTERS)
    ]
    job_title: Annotated[str | None, Field(max_length=MAX_TITLE_CHARACTERS)] = None


class RequirementOut(StrictModel):
    any_of: Annotated[list[str], Field(min_length=1)]
    preferred: bool
    matched_by: str | None


class ComponentOut(StrictModel):
    points: Annotated[float, Field(ge=0, le=100)]
    weight: Annotated[float, Field(ge=0, le=100)]


class MatchResponse(StrictModel):
    score: Annotated[int, Field(ge=0, le=100)]
    skills: ComponentOut
    keywords: ComponentOut
    role: ComponentOut
    matched_skills: list[RequirementOut]
    missing_skills: list[RequirementOut]
    matched_keywords: list[str]
    missing_keywords: list[str]
    job_roles: list[Role]
    few_skills: bool
    scoring_version: str = SCORING_VERSION


@router.post("/match", response_model=MatchResponse)
def match(body: MatchRequest) -> MatchResponse:
    """Score a resume against a job description. Nothing is stored or logged."""
    try:
        result = score_match(
            clean_text(body.resume_text), clean_text(body.job_description), body.job_title
        )
    except NoSkillsError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail={"code": "no_skills"}
        ) from exc
    return MatchResponse.model_validate(result)
