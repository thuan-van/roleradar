from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.matching.roles import Role
from app.matching.score import (
    SCORING_VERSION,
    AdjustmentReason,
    NoSkillsError,
    prepare_resume,
    score_match,
    score_prepared,
)
from app.resumes.extract import MAX_CHARACTERS as MAX_RESUME_CHARACTERS
from app.resumes.extract import clean_text
from app.security import get_caller, get_current_user

router = APIRouter(prefix="/api/v1", tags=["matching"])

# Keep in sync with frontend/src/lib/matching/input.ts.
MIN_DESCRIPTION_CHARACTERS = 100
MAX_DESCRIPTION_CHARACTERS = 20_000
MAX_TITLE_CHARACTERS = 200
MAX_BATCH_JOBS = 20


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


ResumeText = Annotated[str, Field(min_length=1, max_length=MAX_RESUME_CHARACTERS)]


class JobIn(StrictModel):
    job_description: Annotated[
        str, Field(min_length=MIN_DESCRIPTION_CHARACTERS, max_length=MAX_DESCRIPTION_CHARACTERS)
    ]
    job_title: Annotated[str | None, Field(max_length=MAX_TITLE_CHARACTERS)] = None


class MatchRequest(JobIn):
    resume_text: ResumeText


class BatchRequest(StrictModel):
    resume_text: ResumeText
    jobs: Annotated[list[JobIn], Field(min_length=1, max_length=MAX_BATCH_JOBS)]


class RequirementOut(StrictModel):
    any_of: Annotated[list[str], Field(min_length=1)]
    preferred: bool
    matched_by: str | None


class ComponentOut(StrictModel):
    points: Annotated[float, Field(ge=0, le=100)]
    weight: Annotated[float, Field(ge=0, le=100)]


class AdjustmentOut(StrictModel):
    reason: AdjustmentReason
    points: Annotated[float, Field(ge=-100, le=0)]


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
    adjustments: list[AdjustmentOut]
    scoring_version: str = SCORING_VERSION


@router.post("/match", response_model=MatchResponse, dependencies=[Depends(get_current_user)])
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


class BatchScore(StrictModel):
    score: Annotated[int, Field(ge=0, le=100)]
    few_skills: bool
    missing_skills: list[str]


class BatchResponse(StrictModel):
    # In the order of the request. Null for a job with no recognizable skills.
    results: list[BatchScore | None]
    scoring_version: str = SCORING_VERSION


class VersionResponse(StrictModel):
    scoring_version: str = SCORING_VERSION


@router.post("/match/batch", response_model=BatchResponse, dependencies=[Depends(get_caller)])
def match_batch(body: BatchRequest) -> BatchResponse:
    """Score a resume against several jobs, exactly as /match does. Nothing is stored or logged."""
    resume = prepare_resume(clean_text(body.resume_text))

    def score(job: JobIn) -> BatchScore | None:
        try:
            result = score_prepared(resume, clean_text(job.job_description), job.job_title)
        except NoSkillsError:
            return None
        return BatchScore(
            score=result.score,
            few_skills=result.few_skills,
            missing_skills=[" or ".join(item.any_of) for item in result.missing_skills],
        )

    return BatchResponse(results=[score(job) for job in body.jobs])


@router.get("/match/version", response_model=VersionResponse, dependencies=[Depends(get_caller)])
def match_version() -> VersionResponse:
    """The current scoring rules. Scores saved with another version are out of date."""
    return VersionResponse()
