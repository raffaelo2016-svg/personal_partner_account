"""Схемы кастомных эмодзи: каталог для чата и управление в админке."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class EmojiRead(BaseModel):
    """Эмодзи для чата: код и presigned-ссылка на картинку."""

    id: str
    code: str
    name: str
    url: str


class AdminEmojiRead(EmojiRead):
    """Эмодзи для админки: служебные поля и состояние."""

    is_active: bool
    sort_order: int
    size: int
    mime_type: str
    created_at: datetime


class EmojiUpdate(BaseModel):
    """Частичное обновление: неуказанные поля не меняются.

    Смысловые ограничения (длина названия, формат кода) проверяет сервис:
    так POST multipart и PATCH JSON отвечают одинаково.
    """

    name: str | None = Field(default=None, max_length=60)
    code: str | None = Field(default=None, max_length=64)
    is_active: bool | None = None
    sort_order: int | None = None
