import logging
from functools import lru_cache
from typing import Annotated

from anyio import to_thread
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.api.match import MAX_TITLE_CHARACTERS
from app.config import Settings, get_settings
from app.resumes.extract import MAX_CHARACTERS as MAX_RESUME_CHARACTERS
from app.resumes.extract import clean_text
from app.security import CurrentUser, get_current_user
from app.suggestions.client import SuggestionError, SuggestionErrorCode, request_drafts
from app.suggestions.grounding import MAX_SUGGESTIONS, keep_grounded, remove_contact_details
from app.suggestions.limits import LimitReachedError, RequestLimiter, TooBusyError
from app.suggestions.prompt import PROMPT_VERSION, PromptInput

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/suggestions", tags=["suggestions"], dependencies=[Depends(get_current_user)]
)

_STATUS_BY_CODE = {
    SuggestionErrorCode.DISABLED: status.HTTP_503_SERVICE_UNAVAILABLE,
    SuggestionErrorCode.MISCONFIGURED: status.HTTP_503_SERVICE_UNAVAILABLE,
    SuggestionErrorCode.RATE_LIMITED: status.HTTP_429_TOO_MANY_REQUESTS,
    SuggestionErrorCode.PROVIDER_BUSY: status.HTTP_503_SERVICE_UNAVAILABLE,
    SuggestionErrorCode.TIMEOUT: status.HTTP_504_GATEWAY_TIMEOUT,
    SuggestionErrorCode.DECLINED: status.HTTP_422_UNPROCESSABLE_CONTENT,
    SuggestionErrorCode.INVALID_REPLY: status.HTTP_502_BAD_GATEWAY,
}


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


Names = Annotated[list[Annotated[str, Field(min_length=1, max_length=100)]], Field(max_length=300)]


class SuggestionsRequest(StrictModel):
    resume_text: Annotated[str, Field(min_length=1, max_length=MAX_RESUME_CHARACTERS)]
    job_title: Annotated[str | None, Field(max_length=MAX_TITLE_CHARACTERS)] = None
    matched_skills: Names
    missing_skills: Names
    job_keywords: Names


class SuggestionOut(StrictModel):
    source: str
    suggestion: str
    skills: list[str]


class SuggestionsResponse(StrictModel):
    """`suggestions` is empty when nothing the model wrote passed our checks."""

    suggestions: Annotated[list[SuggestionOut], Field(max_length=MAX_SUGGESTIONS)]
    model: str
    prompt_version: str = PROMPT_VERSION
    input_tokens: Annotated[int, Field(ge=0)]
    output_tokens: Annotated[int, Field(ge=0)]


class StatusResponse(StrictModel):
    enabled: bool


@lru_cache
def get_limiter() -> RequestLimiter:
    return RequestLimiter()


@router.get("/status", response_model=StatusResponse)
def suggestions_status(settings: Annotated[Settings, Depends(get_settings)]) -> StatusResponse:
    return StatusResponse(enabled=settings.anthropic_api_key is not None)


@router.post("", response_model=SuggestionsResponse)
async def suggest(
    body: SuggestionsRequest,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
    limiter: Annotated[RequestLimiter, Depends(get_limiter)],
) -> SuggestionsResponse:
    """Suggest rewrites of bullets already in a resume. Nothing is stored."""
    try:
        if settings.anthropic_api_key is None:
            raise SuggestionError(SuggestionErrorCode.DISABLED)
        resume = remove_contact_details(clean_text(body.resume_text))
        with limiter.slot(user.id):
            reply = await request_drafts(
                settings,
                PromptInput(
                    resume=resume,
                    job_title=body.job_title,
                    matched_skills=body.matched_skills,
                    missing_skills=body.missing_skills,
                    job_keywords=body.job_keywords,
                ),
            )
    except LimitReachedError as exc:
        raise _http_error(SuggestionErrorCode.RATE_LIMITED) from exc
    except TooBusyError as exc:
        raise _http_error(SuggestionErrorCode.PROVIDER_BUSY) from exc
    except SuggestionError as exc:
        raise _http_error(exc.code) from exc

    kept = await to_thread.run_sync(
        keep_grounded, reply.drafts, resume, body.matched_skills, body.job_keywords
    )
    # Counts only: never log resume text or suggestions.
    logger.info(
        "Suggestions: kept %d of %d, %d tokens in, %d out",
        len(kept),
        len(reply.drafts),
        reply.input_tokens,
        reply.output_tokens,
    )
    return SuggestionsResponse(
        suggestions=[SuggestionOut.model_validate(item) for item in kept],
        model=reply.model,
        input_tokens=reply.input_tokens,
        output_tokens=reply.output_tokens,
    )


def _http_error(code: SuggestionErrorCode) -> HTTPException:
    logger.info("Suggestions failed: %s", code)
    return HTTPException(status_code=_STATUS_BY_CODE[code], detail={"code": code})
