"""The call to Claude, and what can go wrong with it."""

import asyncio
import logging
from dataclasses import dataclass
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, ValidationError

from app.config import Settings
from app.suggestions.grounding import Draft
from app.suggestions.prompt import OUTPUT_SCHEMA, SYSTEM_PROMPT, PromptInput, build_user_message

logger = logging.getLogger(__name__)

# The whole call, retry included. Next.js waits a little longer (suggestion-actions.ts).
DEADLINE_SECONDS = 45
MAX_RETRIES = 1
# Includes the model's thinking. Also caps what one call can cost.
MAX_OUTPUT_TOKENS = 8_000


class SuggestionErrorCode(StrEnum):
    """Keep in sync with frontend/src/lib/suggestions/suggestions.ts."""

    DISABLED = "disabled"  # No API key.
    MISCONFIGURED = "misconfigured"  # Key, billing, spend limit or model name. Ours to fix.
    RATE_LIMITED = "rate_limited"  # This user, by our own limits.
    PROVIDER_BUSY = "provider_busy"
    TIMEOUT = "timeout"
    DECLINED = "declined"  # The model refused.
    INVALID_REPLY = "invalid_reply"


class SuggestionError(Exception):
    def __init__(self, code: SuggestionErrorCode) -> None:
        super().__init__(code.value)
        self.code = code


class _DraftModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    source: str
    suggestion: str


class _ReplyModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    suggestions: list[_DraftModel]


@dataclass(frozen=True)
class Reply:
    drafts: list[Draft]
    model: str
    input_tokens: int
    output_tokens: int


async def request_drafts(settings: Settings, data: PromptInput) -> Reply:
    if settings.anthropic_api_key is None:
        raise SuggestionError(SuggestionErrorCode.DISABLED)

    import anthropic  # Imported here: it's slow to load, and unused when the feature is off.

    try:
        async with (
            asyncio.timeout(DEADLINE_SECONDS),
            anthropic.AsyncAnthropic(
                api_key=settings.anthropic_api_key.get_secret_value(),
                base_url=settings.anthropic_base_url,
                timeout=DEADLINE_SECONDS,
                max_retries=MAX_RETRIES,
            ) as client,
        ):
            message = await client.messages.create(
                model=settings.anthropic_model,
                max_tokens=MAX_OUTPUT_TOKENS,
                system=SYSTEM_PROMPT,
                thinking={"type": "adaptive"},
                output_config={
                    "effort": "low",
                    "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA},
                },
                messages=[{"role": "user", "content": build_user_message(data)}],
            )
    except (TimeoutError, anthropic.APITimeoutError) as exc:
        raise SuggestionError(SuggestionErrorCode.TIMEOUT) from exc
    except anthropic.APIConnectionError as exc:
        raise SuggestionError(SuggestionErrorCode.PROVIDER_BUSY) from exc
    except anthropic.APIStatusError as exc:
        raise _status_error(exc) from exc
    except anthropic.APIError as exc:
        raise SuggestionError(SuggestionErrorCode.INVALID_REPLY) from exc

    if message.stop_reason == "refusal":
        raise SuggestionError(SuggestionErrorCode.DECLINED)
    text = "".join(block.text for block in message.content if block.type == "text")
    try:
        if message.stop_reason != "end_turn":  # Cut off, so the JSON is incomplete.
            raise ValueError
        reply = _ReplyModel.model_validate_json(text)
    except (ValidationError, ValueError) as exc:
        raise SuggestionError(SuggestionErrorCode.INVALID_REPLY) from exc
    return Reply(
        drafts=[Draft(item.source, item.suggestion) for item in reply.suggestions],
        model=message.model,
        input_tokens=message.usage.input_tokens,
        output_tokens=message.usage.output_tokens,
    )


def _status_error(exc: Exception) -> SuggestionError:
    status = getattr(exc, "status_code", 0)
    # A 429 normally means "slow down", but with this code it's the monthly spending cap.
    out_of_budget = getattr(exc, "error_code", None) == "enforced_spend_limit_reached"
    if (status == 429 and not out_of_budget) or status >= 500:
        return SuggestionError(SuggestionErrorCode.PROVIDER_BUSY)
    # The status and type only. The message can quote what we sent.
    logger.error("Claude refused our request: %s %s", status, getattr(exc, "type", None))
    return SuggestionError(SuggestionErrorCode.MISCONFIGURED)
