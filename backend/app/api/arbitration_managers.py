"""Справочник арбитражных управляющих в настройках.

Список читают все администраторы — без него нельзя заполнить карточку
клиента. Создавать, править, архивировать и удалять записи может только
супер-администратор.
"""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_role
from app.database import get_db
from app.models.user import User
from app.schemas.arbitration_manager import (
    ArbitrationManagerCreate,
    ArbitrationManagerDeleteResult,
    ArbitrationManagerRead,
    ArbitrationManagerUpdate,
)
from app.services import arbitration_manager_service
from app.services.audit import audit_log

router = APIRouter(prefix="/admin/arbitration-managers", tags=["admin-arbitration-managers"])


@router.get("", response_model=list[ArbitrationManagerRead])
async def list_arbitration_managers(
    include_archived: bool = Query(False),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user: User = Depends(require_role("admin")),  # noqa: B008
):
    """Активные АУ для выбора в карточке; с include_archived — весь справочник."""
    return await arbitration_manager_service.list_managers(db, include_archived=include_archived)


@router.post("", response_model=ArbitrationManagerRead, status_code=201)
async def create_arbitration_manager(
    body: ArbitrationManagerCreate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    manager = await arbitration_manager_service.create_manager(db, body)
    await db.commit()
    audit_log(
        action="create_arbitration_manager",
        user_id=str(actor.id),
        target_id=manager.id,
        target_type="arbitration_manager",
    )
    return manager


@router.patch("/{manager_id}", response_model=ArbitrationManagerRead)
async def update_arbitration_manager(
    manager_id: uuid.UUID,
    body: ArbitrationManagerUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    manager = await arbitration_manager_service.update_manager(db, manager_id, body)
    await db.commit()
    audit_log(
        action="update_arbitration_manager",
        user_id=str(actor.id),
        target_id=manager.id,
        target_type="arbitration_manager",
        details=body.model_dump(exclude_unset=True),
    )
    return manager


@router.post("/{manager_id}/restore", response_model=ArbitrationManagerRead)
async def restore_arbitration_manager(
    manager_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    manager = await arbitration_manager_service.restore_manager(db, manager_id)
    await db.commit()
    audit_log(
        action="restore_arbitration_manager",
        user_id=str(actor.id),
        target_id=manager.id,
        target_type="arbitration_manager",
    )
    return manager


@router.delete("/{manager_id}", response_model=ArbitrationManagerDeleteResult)
async def delete_arbitration_manager(
    manager_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    """Удаляет запись, если за ней нет клиентов, иначе отправляет в архив."""
    result = await arbitration_manager_service.delete_manager(db, manager_id)
    await db.commit()
    audit_log(
        action="archive_arbitration_manager" if result.action == "archived" else "delete_arbitration_manager",
        user_id=str(actor.id),
        target_id=result.id,
        target_type="arbitration_manager",
        details={"action": result.action, "clients_count": result.clients_count},
    )
    return result
