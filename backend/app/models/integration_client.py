from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin
from app.models.types import UTCDateTime


class IntegrationClient(Base, TimestampMixin):
    """Машинная учётка внешней системы, читающей клиентов.

    Секрет хранится только хешем: он выдаётся один раз и не восстанавливается.
    Отзыв — ``is_active = false``, без перезапуска приложения.

    ``client_id`` — публичный идентификатор, попадает в токен и журналы;
    ``scope_id`` — набор данных, к которому учётке разрешён доступ.
    """

    __tablename__ = "integration_clients"
    __table_args__ = (Index("ix_integration_clients_active", "is_active"),)

    client_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    secret_hash: Mapped[str] = mapped_column(String(128))
    scope_id: Mapped[str] = mapped_column(String(64), default="uriteh-clients-v1")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, default=None)

    def __repr__(self) -> str:
        return f"<IntegrationClient {self.client_id} active={self.is_active}>"
