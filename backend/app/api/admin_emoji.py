"""Управление кастомными эмодзи: только администраторы."""

import uuid

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_role
from app.database import get_db
from app.models.user import User
from app.schemas.emoji import AdminEmojiRead, EmojiUpdate
from app.services import emoji_service

router = APIRouter(prefix="/admin/emoji", tags=["admin-emoji"])


@router.get("", response_model=list[AdminEmojiRead])
async def list_emoji(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _: User = Depends(require_role("admin")),  # noqa: B008
):
    """Все эмодзи, включая выключенные: админке нужен полный набор."""
    return await emoji_service.list_all(db)


@router.post("", response_model=AdminEmojiRead, status_code=201)
async def upload_emoji(
    file: UploadFile = File(...),  # noqa: B008
    name: str = Form(...),  # noqa: B008
    code: str | None = Form(default=None),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    actor: User = Depends(require_role("admin")),  # noqa: B008
):
    """Загрузить картинку (PNG/WebP/GIF до 512 КБ) и создать эмодзи."""
    item = await emoji_service.create_emoji(db, actor, file=file, name=name, code=code)
    await db.commit()
    return item


@router.patch("/{emoji_id}", response_model=AdminEmojiRead)
async def update_emoji(
    emoji_id: uuid.UUID,
    body: EmojiUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _: User = Depends(require_role("admin")),  # noqa: B008
):
    item = await emoji_service.update_emoji(db, emoji_id, body)
    await db.commit()
    return item


@router.delete("/{emoji_id}", status_code=204)
async def delete_emoji(
    emoji_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _: User = Depends(require_role("admin")),  # noqa: B008
):
    await emoji_service.remove_emoji(db, emoji_id)
    await db.commit()
