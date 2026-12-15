from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from app.security import CurrentUser, get_current_user

router = APIRouter(prefix="/api/v1", tags=["auth"])


class MeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: str


@router.get("/me", response_model=MeResponse)
def me(user: Annotated[CurrentUser, Depends(get_current_user)]) -> MeResponse:
    """Echo the verified identity, so the frontend can confirm the two services agree."""
    return MeResponse(user_id=user.id)
