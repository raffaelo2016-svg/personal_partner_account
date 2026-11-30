"""Профиль пользователя: «Обо мне», аватар, персональный администратор."""

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.user import User
from app.schemas.profile import AvatarRead, ManagerRead, ProfileRead, ProfileUpdate
from app.services import profile_service

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get("", response_model=ProfileRead)
async def get_my_profile(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    return await profile_service.get_profile(db, current_user)


@router.patch("", response_model=ProfileRead)
async def update_my_profile(
    body: ProfileUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    profile = await profile_service.update_profile(db, current_user, body)
    await db.commit()
    return profile


@router.put("/avatar", response_model=AvatarRead)
async def upload_my_avatar(
    file: UploadFile = File(...),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    avatar_url = await profile_service.set_avatar(db, current_user, file)
    await db.commit()
    return AvatarRead(avatar_url=avatar_url)


@router.delete("/avatar", status_code=204)
async def delete_my_avatar(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    await profile_service.remove_avatar(db, current_user)
    await db.commit()


@router.get("/manager", response_model=ManagerRead | None)
async def get_my_manager(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    """Персональный администратор партнёра; null — если не закреплён."""
    return await profile_service.get_manager(db, current_user)
