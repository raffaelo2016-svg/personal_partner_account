"""Каталог кастомных эмодзи для чата: доступен любому авторизованному."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.user import User
from app.schemas.emoji import EmojiRead
from app.services import emoji_service

router = APIRouter(prefix="/emoji", tags=["emoji"])


@router.get("", response_model=list[EmojiRead])
async def list_emoji(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _: User = Depends(get_current_user),  # noqa: B008
):
    """Включённые эмодзи с presigned-ссылками: их рисует чат."""
    return await emoji_service.list_active(db)
