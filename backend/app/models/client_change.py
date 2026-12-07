from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, Identity, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.types import UTCDateTime, XID8


class ClientChange(Base):
    """Журнал подтверждённых изменений клиента. Только добавление.

    Изменения пишет триггер ``trg_clients_log_change`` (см.
    ``app/services/client_change_journal.py``), а не код приложения: клиента
    правят из кабинета, админки, импорта и фоновых задач, и перехват на уровне
    базы — единственный способ не потерять чужую правку.

    Строка появляется, только если изменилось одно из трёх выгружаемых полей
    (ФИО, ИНН, номер дела) либо клиента пометили удалённым. Статус, отметка
    «проверен», синхронизация с Битриксом и прочие поля поток не создают.

    В строке лежит копия ФИО, ИНН и номера дела на момент события, поэтому пара
    ``client_id + revision`` навсегда означает одно и то же содержимое, даже
    если клиента уже переписали.

    ``txid`` — номер транзакции, в которой появилось событие. Читать журнал
    нужно в порядке ``(txid, id)`` и только до подтверждённой границы
    ``pg_snapshot_xmin(pg_current_snapshot())``: тогда поздно завершившаяся
    транзакция с меньшим ``id`` не окажется за уже выданным курсором.
    """

    __tablename__ = "client_changes"
    __table_args__ = (
        CheckConstraint(
            "operation IN ('upsert', 'remove')",
            name="ck_client_changes_operation",
        ),
        CheckConstraint(
            "(operation = 'remove') = (reason IS NOT NULL)",
            name="ck_client_changes_reason",
        ),
        Index("ix_client_changes_order", "txid", "id"),
        Index("ix_client_changes_client_revision", "client_id", "revision", unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    txid: Mapped[str] = mapped_column(XID8, server_default=text("pg_current_xact_id()"))
    client_id: Mapped[uuid.UUID] = mapped_column()
    partner_id: Mapped[uuid.UUID] = mapped_column()
    revision: Mapped[int] = mapped_column(BigInteger)
    operation: Mapped[str] = mapped_column(String(10))
    full_name: Mapped[str | None] = mapped_column(String(255), default=None)
    inn: Mapped[str | None] = mapped_column(String(12), default=None)
    case_number: Mapped[str | None] = mapped_column(String(50), default=None)
    reason: Mapped[str | None] = mapped_column(String(20), default=None)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now())

    def __repr__(self) -> str:
        return (
            f"<ClientChange {self.client_id} rev={self.revision} "
            f"{self.operation}>"
        )
