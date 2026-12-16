import logging

from anyio import CapacityLimiter, to_thread
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict

from app.resumes.extract import ExtractionError, ExtractionErrorCode, extract_text
from app.security import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/resumes", tags=["resumes"], dependencies=[Depends(get_current_user)]
)

# Keep in sync with MAX_UPLOAD_BYTES in frontend/src/lib/resumes/upload.ts.
MAX_UPLOAD_BYTES = 4 * 1024 * 1024
# One at a time: each may use most of the memory on Render's free plan (worker.py).
MAX_CONCURRENT_EXTRACTIONS = 1

_limiter = CapacityLimiter(MAX_CONCURRENT_EXTRACTIONS)

_STATUS_BY_CODE = {
    ExtractionErrorCode.TOO_LARGE: status.HTTP_413_CONTENT_TOO_LARGE,
    ExtractionErrorCode.NOT_PDF: status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
}


class ExtractResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    page_count: int


async def read_body(request: Request) -> bytes:
    """Read the body, stopping as soon as it passes the limit, whatever Content-Length claims."""
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_UPLOAD_BYTES:
            raise ExtractionError(ExtractionErrorCode.TOO_LARGE)
    return bytes(body)


@router.post(
    "/extract",
    response_model=ExtractResponse,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
async def extract(request: Request) -> ExtractResponse:
    """Extract text from a PDF sent as the raw request body. Nothing is stored."""
    try:
        data = await read_body(request)
        extracted = await to_thread.run_sync(extract_text, data, limiter=_limiter)
    except ExtractionError as exc:
        # The code only: never log a resume's contents or file name.
        logger.info("Resume rejected: %s", exc.code)
        raise HTTPException(
            status_code=_STATUS_BY_CODE.get(exc.code, status.HTTP_422_UNPROCESSABLE_CONTENT),
            detail={"code": exc.code},
        ) from exc
    return ExtractResponse(text=extracted.text, page_count=extracted.page_count)
