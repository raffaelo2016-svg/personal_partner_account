"""Закрепление партнёров за персональным администратором.

Доступ только у super_admin: обычный администратор видит результат
в карточке партнёра, но менять привязку не может.
"""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_role
from app.database import get_db
from app.models.user import User
from app.schemas.partner_manager import AdminPartnersRead, PartnerIdsUpdate
from app.services import partner_manager_service

router = APIRouter(prefix="/admin/users", tags=["admin-partner-managers"])


@router.get("/{admin_id}/partners", response_model=AdminPartnersRead)
async def list_admin_partners(
    admin_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user: User = Depends(require_role("super_admin")),  # noqa: B008
):
    return await partner_manager_service.get_admin_partners(db, admin_id)


@router.put("/{admin_id}/partners", response_model=AdminPartnersRead)
async def set_admin_partners(
    admin_id: str,
    body: PartnerIdsUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    result = await partner_manager_service.assign_partners(db, admin_id, body.partner_ids, actor)
    await db.commit()
    return result


@router.delete("/{admin_id}/partners/{partner_id}", status_code=204)
async def detach_admin_partner(
    admin_id: str,
    partner_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("super_admin")),  # noqa: B008
):
    await partner_manager_service.detach_partner(db, admin_id, partner_id, actor)
    await db.commit()
