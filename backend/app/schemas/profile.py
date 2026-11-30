"""Схемы профиля пользователя: «Обо мне», аватар, персональный администратор."""

from pydantic import BaseModel, Field, field_validator

#: В интерфейсе рекомендуем 280 символов, в базе допускаем 500.
BIO_RECOMMENDED_LENGTH = 280

_PROFILE_TEXT_FIELDS = (
    "full_name",
    "position",
    "phone",
    "bio",
    "working_hours",
    "telegram",
    "whatsapp",
)


class ProfileRead(BaseModel):
    id: str
    email: str
    full_name: str | None = None
    role: str
    position: str | None = None
    phone: str | None = None
    bio: str | None = None
    working_hours: str | None = None
    telegram: str | None = None
    whatsapp: str | None = None
    avatar_url: str | None = None
    # Реквизиты компании — только у партнёра, у сотрудников null.
    company_name: str | None = None
    company_inn: str | None = None
    region: str | None = None


class ProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=255)
    position: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    bio: str | None = Field(default=None, max_length=500)
    working_hours: str | None = Field(default=None, max_length=120)
    telegram: str | None = Field(default=None, max_length=120)
    whatsapp: str | None = Field(default=None, max_length=30)

    @field_validator(*_PROFILE_TEXT_FIELDS, mode="before")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        """Обрезаем пробелы; пустая строка очищает поле."""
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        return value.strip() or None


class AvatarRead(BaseModel):
    avatar_url: str


class ManagerRead(BaseModel):
    """Персональный администратор партнёра (контакты для чата)."""

    id: str
    full_name: str | None = None
    position: str | None = None
    avatar_url: str | None = None
    phone: str | None = None
    working_hours: str | None = None
    telegram: str | None = None
    whatsapp: str | None = None
    bio: str | None = None
