import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class _StrippedOptional(BaseModel):
    """Пустые поля из формы сохраняем как NULL, а не как пустую строку."""

    model_config = ConfigDict(str_strip_whitespace=True)

    @field_validator("sro", "phone", "email", mode="before", check_fields=False)
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value


class ArbitrationManagerCreate(_StrippedOptional):
    full_name: str = Field(min_length=1, max_length=255)
    sro: str | None = Field(None, max_length=255)
    phone: str | None = Field(None, max_length=50)
    email: str | None = Field(None, max_length=255)


class ArbitrationManagerUpdate(_StrippedOptional):
    full_name: str | None = Field(None, min_length=1, max_length=255)
    sro: str | None = Field(None, max_length=255)
    phone: str | None = Field(None, max_length=50)
    email: str | None = Field(None, max_length=255)


class ArbitrationManagerRead(BaseModel):
    id: str
    full_name: str
    sro: str | None = None
    phone: str | None = None
    email: str | None = None
    is_archived: bool = False
    # Сколько клиентов уже закреплено: по этому числу решается, можно ли
    # удалить запись совсем или только отправить её в архив.
    clients_count: int = 0
    created_at: datetime
    updated_at: datetime


class ClientArbitrationManagerUpdate(BaseModel):
    """Выбор АУ в карточке клиента. ``null`` — снять назначение."""

    arbitration_manager_id: uuid.UUID | None = None


class ArbitrationManagerDeleteResult(BaseModel):
    id: str
    action: Literal["deleted", "archived"]
    clients_count: int
