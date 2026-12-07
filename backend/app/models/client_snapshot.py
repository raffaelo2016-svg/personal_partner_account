from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.types import UTCDateTime, XID8


class ClientSnapshot(Base):
    """Короткая копия клиентов на момент начала обхода.

    Первый запрос обмена собирает копию в одной транзакции и дальше отдаёт её
    страницами, не удерживая открытую транзакцию на всё время HTTP-пагинации.
    Копия живёт 7 суток, потом удаляется уборкой.

    ``checkpoint_txid`` / ``checkpoint_position`` — граница выдачи изменений на
    момент копии: после последней страницы потребитель продолжает дельту
    ровно с неё, поэтому изменения между копией и окончанием обхода не теряются.
    """

    __tablename__ = "client_snapshots"
    __table_args__ = (Index("ix_client_snapshots_expires", "expires_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    created_by: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    total_items: Mapped[int] = mapped_column(BigInteger, default=0)
    checkpoint_txid: Mapped[str] = mapped_column(XID8)
    checkpoint_position: Mapped[int] = mapped_column(BigInteger, default=0)

    def __repr__(self) -> str:
        return f"<ClientSnapshot {self.id} items={self.total_items}>"


class ClientSnapshotItem(Base):
    """Строка копии. ``position`` задаёт порядок обхода внутри копии."""

    __tablename__ = "client_snapshot_items"

    snapshot_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("client_snapshots.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    client_id: Mapped[uuid.UUID] = mapped_column()
    revision: Mapped[int] = mapped_column(BigInteger)
    full_name: Mapped[str | None] = mapped_column(String(255), default=None)
    inn: Mapped[str | None] = mapped_column(String(12), default=None)
    case_number: Mapped[str | None] = mapped_column(String(50), default=None)
