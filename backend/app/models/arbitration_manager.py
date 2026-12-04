from __future__ import annotations

import uuid

from sqlalchemy import Boolean, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class ArbitrationManager(Base, TimestampMixin):
    """Арбитражный управляющий.

    Справочник ведётся супер-администратором в настройках, а администратор
    выбирает управляющего в карточке клиента. Записи не удаляются, а уходят
    в архив, если за ними уже закреплены клиенты, — иначе в карточках
    остались бы ссылки на пустое место.
    """

    __tablename__ = "arbitration_managers"
    __table_args__ = (Index("ix_arbitration_managers_is_archived", "is_archived"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    full_name: Mapped[str] = mapped_column(String(255))
    sro: Mapped[str | None] = mapped_column(String(255), default=None)
    phone: Mapped[str | None] = mapped_column(String(50), default=None)
    email: Mapped[str | None] = mapped_column(String(255), default=None)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))

    def __repr__(self) -> str:
        return f"<ArbitrationManager {self.full_name} archived={self.is_archived}>"
