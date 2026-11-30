"""Профиль пользователя: чтение, редактирование, аватар, персональный администратор."""

from __future__ import annotations

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.partner import Partner
from app.models.user import User
from app.schemas.profile import ManagerRead, ProfileRead, ProfileUpdate
from app.services import avatar_service

#: Кто может быть персональным администратором партнёра.
MANAGER_ROLES = ("admin", "super_admin")


def _clean(value: str | None) -> str | None:
    return " ".join((value or "").split()).strip() or None


def _person_name(user: User | None) -> str | None:
    if user is None:
        return None
    return _clean(user.full_name) or _clean(user.email)


async def get_partner_for_user(session: AsyncSession, user: User) -> Partner | None:
    if user.role != "partner":
        return None
    result = await session.execute(
        select(Partner).where(
            Partner.user_id == user.id,
            Partner.deleted_at.is_(None),
        )
    )
    return result.scalar_one_or_none()


def _profile_read(user: User, partner: Partner | None) -> ProfileRead:
    return ProfileRead(
        id=str(user.id),
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        position=user.position,
        phone=user.phone,
        bio=user.bio,
        working_hours=user.working_hours,
        telegram=user.telegram,
        whatsapp=user.whatsapp,
        avatar_url=avatar_service.build_avatar_url(user.avatar_key),
        company_name=partner.company_name if partner else None,
        company_inn=partner.inn if partner else None,
        region=partner.region if partner else None,
    )


async def get_profile(session: AsyncSession, user: User) -> ProfileRead:
    return _profile_read(user, await get_partner_for_user(session, user))


async def update_profile(session: AsyncSession, user: User, data: ProfileUpdate) -> ProfileRead:
    for field, value in data.model_dump(exclude_unset=True).items():
        if hasattr(user, field):
            setattr(user, field, value)
    await session.flush()
    return await get_profile(session, user)


async def set_avatar(session: AsyncSession, user: User, file: UploadFile) -> str:
    """Сохранить новый аватар и удалить предыдущий. Возвращает presigned-ссылку."""
    data, extension, mime_type = await avatar_service.read_avatar_upload(file)

    previous_key = user.avatar_key
    new_key = await avatar_service.store_avatar(user, data, extension, mime_type)
    try:
        user.avatar_key = new_key
        await session.flush()
    except Exception:
        user.avatar_key = previous_key
        await avatar_service.delete_avatar(new_key)
        raise

    if previous_key and previous_key != new_key:
        await avatar_service.delete_avatar(previous_key)

    return avatar_service.build_avatar_url(new_key) or ""


async def remove_avatar(session: AsyncSession, user: User) -> None:
    previous_key = user.avatar_key
    if not previous_key:
        return
    user.avatar_key = None
    await session.flush()
    await avatar_service.delete_avatar(previous_key)


async def get_manager(session: AsyncSession, user: User) -> ManagerRead | None:
    """Персональный администратор партнёра.

    Для сотрудников возвращаем null: персональный администратор есть только
    у партнёра, а ответ без данных не раскрывает лишнего.
    """
    partner = await get_partner_for_user(session, user)
    if partner is None or partner.manager_user_id is None:
        return None

    manager = await session.get(User, partner.manager_user_id)
    if manager is None or manager.role not in MANAGER_ROLES:
        return None

    return ManagerRead(
        id=str(manager.id),
        full_name=_person_name(manager),
        position=manager.position,
        avatar_url=avatar_service.build_avatar_url(manager.avatar_key),
        phone=manager.phone,
        working_hours=manager.working_hours,
        telegram=manager.telegram,
        whatsapp=manager.whatsapp,
        bio=manager.bio,
    )
