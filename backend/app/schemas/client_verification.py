from pydantic import BaseModel, Field

from app.schemas.client import ClientRead


class ClientVerificationUpdate(BaseModel):
    checked: bool
    comment: str | None = Field(default=None, max_length=1000)


class VerificationSummary(BaseModel):
    total: int
    checked: int
    unchecked: int


class VerificationQueue(VerificationSummary):
    items: list[ClientRead]
