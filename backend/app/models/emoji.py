"""Кастомные эмодзи URITECH для чата кабинета.

Эмодзи — это картинка в S3 и короткий код: в тексте сообщения он хранится
как ``:code:``. Отдельная таблица нужна, чтобы админ управлял набором
(активность, порядок), а чат получал готовый каталог.
"""

from __future__ import annotations

import uuid

from sqlalchemy import Boolean, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class CustomEmoji(Base, TimestampMixin):
    __tablename__ = "custom_emojis"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    #: Код в тексте сообщения: ``:code:``.
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    s3_key: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    #: Кто загрузил; удаление пользователя не уносит эмодзи из набора.
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        default=None,
    )
