"""Аватары пользователей: проверка файла, хранение в S3, presigned-ссылки.

Ключ объекта — ``avatars/{user_id}/{uuid}.{ext}``: по префиксу видно владельца,
а uuid не даёт предсказать ссылку и не конфликтует при повторной загрузке.
Тип определяется по сигнатуре файла, а не по имени: клиент может прислать
``photo.png`` с JPEG внутри.
"""

from __future__ import annotations

import uuid

import structlog
from fastapi import UploadFile

from app.core.exceptions import BadRequest, FileTooLarge, UnsupportedFileType
from app.models.user import User
from app.services.s3_service import delete_file_async, get_presigned_url, upload_object_async

logger = structlog.get_logger()

AVATAR_MAX_SIZE_BYTES = 5 * 1024 * 1024
AVATAR_URL_TTL_SECONDS = 24 * 60 * 60

#: Сигнатуры допустимых форматов: (расширение, MIME).
_JPEG = (".jpg", "image/jpeg")
_PNG = (".png", "image/png")
_WEBP = (".webp", "image/webp")
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def detect_avatar_type(data: bytes) -> tuple[str, str] | None:
    """Вернуть (расширение, MIME) по сигнатуре файла или None."""
    if data.startswith(b"\xff\xd8\xff"):
        return _JPEG
    if data.startswith(_PNG_MAGIC):
        return _PNG
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return _WEBP
    return None


def avatar_key_for(user_id: uuid.UUID | str, extension: str) -> str:
    return f"avatars/{user_id}/{uuid.uuid4()}{extension}"


def build_avatar_url(avatar_key: str | None) -> str | None:
    """Presigned-ссылка на аватар (1 час) или None, если аватара нет."""
    if not avatar_key:
        return None
    return get_presigned_url(avatar_key, AVATAR_URL_TTL_SECONDS)


async def read_avatar_upload(file: UploadFile) -> tuple[bytes, str, str]:
    """Прочитать и проверить загруженный файл: (данные, расширение, MIME)."""
    if not file.filename:
        raise BadRequest("Файл не выбран")

    data = await file.read(AVATAR_MAX_SIZE_BYTES + 1)
    if len(data) > AVATAR_MAX_SIZE_BYTES:
        raise FileTooLarge()
    detected = detect_avatar_type(data)
    if detected is None:
        raise UnsupportedFileType()

    extension, mime_type = detected
    return data, extension, mime_type


async def store_avatar(user: User, data: bytes, extension: str, mime_type: str) -> str:
    """Загрузить аватар и вернуть его S3-ключ."""
    key = avatar_key_for(user.id, extension)
    await upload_object_async(data, key, mime_type)
    logger.info("avatar_uploaded", user_id=str(user.id), key=key, size=len(data))
    return key


async def delete_avatar(avatar_key: str | None) -> None:
    """Удалить объект; ошибка S3 не должна ломать сохранение профиля."""
    if not avatar_key:
        return
    try:
        await delete_file_async(avatar_key)
    except Exception as exc:  # noqa: BLE001
        logger.warning("avatar_delete_failed", key=avatar_key, error=str(exc))
