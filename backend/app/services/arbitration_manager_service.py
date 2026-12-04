"""Справочник арбитражных управляющих.

Записи ведёт супер-администратор в настройках, а администратор выбирает
управляющего в карточке клиента. Удаляем запись совсем только если за ней
нет клиентов: иначе у карточек остались бы пустые ссылки, поэтому такие
записи уходят в архив и остаются видны в назначениях.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFound
from app.models.arbitration_manager import ArbitrationManager
from app.models.client import Client
from app.schemas.arbitration_manager import (
    ArbitrationManagerCreate,
    ArbitrationManagerDeleteResult,
    ArbitrationManagerRead,
    ArbitrationManagerUpdate,
)


def _to_read(manager: ArbitrationManager, clients_count: int = 0) -> ArbitrationManagerRead:
    return ArbitrationManagerRead(
        id=str(manager.id),
        full_name=manager.full_name,
        sro=manager.sro,
        phone=manager.phone,
        email=manager.email,
        is_archived=manager.is_archived,
        clients_count=clients_count,
        created_at=manager.created_at,
        updated_at=manager.updated_at,
    )


async def _clients_counts(session: AsyncSession, manager_ids: list[uuid.UUID]) -> dict[str, int]:
    if not manager_ids:
        return {}
    rows = await session.execute(
        select(Client.arbitration_manager_id, func.count())
        .where(
            Client.arbitration_manager_id.in_(manager_ids),
            Client.deleted_at.is_(None),
        )
        .group_by(Client.arbitration_manager_id)
    )
    return {str(manager_id): count for manager_id, count in rows.all()}


async def _clients_count(session: AsyncSession, manager_id: uuid.UUID) -> int:
    counts = await _clients_counts(session, [manager_id])
    return counts.get(str(manager_id), 0)


async def list_managers(
    session: AsyncSession,
    *,
    include_archived: bool = False,
) -> list[ArbitrationManagerRead]:
    query = select(ArbitrationManager)
    if not include_archived:
        query = query.where(ArbitrationManager.is_archived.is_(False))
    query = query.order_by(ArbitrationManager.is_archived, ArbitrationManager.full_name)
    rows = (await session.execute(query)).scalars().all()
    counts = await _clients_counts(session, [manager.id for manager in rows])
    return [_to_read(manager, counts.get(str(manager.id), 0)) for manager in rows]


async def get_manager(session: AsyncSession, manager_id: uuid.UUID) -> ArbitrationManagerRead:
    manager = await session.get(ArbitrationManager, manager_id)
    if manager is None:
        raise NotFound("Арбитражный управляющий не найден")
    return _to_read(manager, await _clients_count(session, manager.id))


async def create_manager(
    session: AsyncSession,
    data: ArbitrationManagerCreate,
) -> ArbitrationManagerRead:
    manager = ArbitrationManager(
        full_name=data.full_name,
        sro=data.sro,
        phone=data.phone,
        email=data.email,
    )
    session.add(manager)
    await session.flush()
    await session.refresh(manager, ["created_at", "updated_at"])
    return _to_read(manager)


async def update_manager(
    session: AsyncSession,
    manager_id: uuid.UUID,
    data: ArbitrationManagerUpdate,
) -> ArbitrationManagerRead:
    manager = await session.get(ArbitrationManager, manager_id)
    if manager is None:
        raise NotFound("Арбитражный управляющий не найден")

    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(manager, field, value)

    await session.flush()
    await session.refresh(manager, ["updated_at"])
    return _to_read(manager, await _clients_count(session, manager.id))


async def delete_manager(
    session: AsyncSession,
    manager_id: uuid.UUID,
) -> ArbitrationManagerDeleteResult:
    manager = await session.get(ArbitrationManager, manager_id)
    if manager is None:
        raise NotFound("Арбитражный управляющий не найден")

    clients_count = await _clients_count(session, manager.id)
    if clients_count:
        manager.is_archived = True
        await session.flush()
        return ArbitrationManagerDeleteResult(
            id=str(manager.id),
            action="archived",
            clients_count=clients_count,
        )

    await session.delete(manager)
    await session.flush()
    return ArbitrationManagerDeleteResult(id=str(manager_id), action="deleted", clients_count=0)


async def restore_manager(
    session: AsyncSession,
    manager_id: uuid.UUID,
) -> ArbitrationManagerRead:
    manager = await session.get(ArbitrationManager, manager_id)
    if manager is None:
        raise NotFound("Арбитражный управляющий не найден")
    manager.is_archived = False
    await session.flush()
    await session.refresh(manager, ["updated_at"])
    return _to_read(manager, await _clients_count(session, manager.id))
