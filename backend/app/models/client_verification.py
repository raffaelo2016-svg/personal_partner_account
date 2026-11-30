from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin
from app.models.types import UTCDateTime


class ClientVerification(Base, TimestampMixin):
    """Ручная отметка «клиент проверен».

    Отдельная таблица, а не поля в ``clients``: проверка не должна менять
    ``clients.updated_at``, иначе клиент выпадает из отчёта «без движения».
    Одна запись на клиента; снятие отметки удаляет запись.
    """

    __tablename__ = "client_verifications"

    client_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("clients.id", ondelete="CASCADE"),
        primary_key=True,
    )
    checked_at: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    checked_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        default=None,
    )
    comment: Mapped[str | None] = mapped_column(Text, default=None)
