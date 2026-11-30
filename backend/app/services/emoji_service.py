"""Кастомные эмодзи: проверка картинки, хранение в S3, коды и ссылки.

Формат определяется по сигнатуре файла, а не по имени или Content-Type:
клиент может прислать ``sticker.png`` с GIF внутри. Набор допустимых
форматов — PNG, WebP и GIF (GIF нужен для анимированных эмодзи).

Код эмодзи — то, что попадает в текст сообщения как ``:code:``. Он либо
задаётся админом, либо генерируется из названия (с транслитерацией),
а при неудаче — как ``emoji_<n>``.
"""

from __future__ import annotations

import re
import uuid

import structlog
from fastapi import UploadFile
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, Conflict, FileTooLarge, NotFound, UnsupportedFileType
from app.models.emoji import CustomEmoji
from app.models.user import User
from app.schemas.emoji import AdminEmojiRead, EmojiRead, EmojiUpdate
from app.services.s3_service import delete_file_async, get_presigned_url, upload_object_async

logger = structlog.get_logger()

#: Требование к картинке: 128×128 рекомендуется, но проверяем только вес.
EMOJI_MAX_SIZE_BYTES = 512 * 1024
EMOJI_URL_TTL_SECONDS = 24 * 60 * 60

EMOJI_MIN_NAME_LENGTH = 2
EMOJI_MAX_NAME_LENGTH = 60
EMOJI_CODE_PATTERN = re.compile(r"^[a-z0-9_]{2,32}$")

DUPLICATE_CODE_MESSAGE = "Эмодзи с таким кодом уже есть"
CODE_HINT = "Код: 2–32 символа — латинские буквы в нижнем регистре, цифры и подчёркивание"

#: Сигнатуры допустимых форматов: (расширение, MIME).
_PNG = (".png", "image/png")
_WEBP = (".webp", "image/webp")
_GIF = (".gif", "image/gif")
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

#: Транслитерация для авто-кода из русского названия («Огонь» → «ogon»).
_TRANSLIT = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "g",
    "д": "d",
    "е": "e",
    "ё": "e",
    "ж": "zh",
    "з": "z",
    "и": "i",
    "й": "i",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "h",
    "ц": "c",
    "ч": "ch",
    "ш": "sh",
    "щ": "sch",
    "ъ": "",
    "ы": "y",
    "ь": "",
    "э": "e",
    "ю": "yu",
    "я": "ya",
}


# ── Проверка файла ────────────────────────────────────────────────


def detect_emoji_type(data: bytes) -> tuple[str, str] | None:
    """Вернуть (расширение, MIME) по сигнатуре файла или None."""
    if data.startswith(_PNG_MAGIC):
        return _PNG
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return _WEBP
    if data.startswith((b"GIF87a", b"GIF89a")):
        return _GIF
    return None


async def read_emoji_upload(file: UploadFile) -> tuple[bytes, str, str]:
    """Прочитать и проверить загруженный файл: (данные, расширение, MIME)."""
    if not file.filename:
        raise BadRequest("Файл не выбран")

    data = await file.read(EMOJI_MAX_SIZE_BYTES + 1)
    if len(data) > EMOJI_MAX_SIZE_BYTES:
        raise FileTooLarge()
    detected = detect_emoji_type(data)
    if detected is None:
        raise UnsupportedFileType()

    extension, mime_type = detected
    return data, extension, mime_type


# ── S3 ────────────────────────────────────────────────────────────


def emoji_key_for(extension: str) -> str:
    return f"emoji/{uuid.uuid4()}{extension}"


def build_emoji_url(s3_key: str) -> str:
    """Presigned-ссылка на картинку эмодзи (24 часа)."""
    return get_presigned_url(s3_key, EMOJI_URL_TTL_SECONDS)


async def store_emoji(data: bytes, extension: str, mime_type: str) -> str:
    """Загрузить картинку и вернуть её S3-ключ."""
    key = emoji_key_for(extension)
    await upload_object_async(data, key, mime_type)
    logger.info("emoji_uploaded", key=key, size=len(data))
    return key


async def remove_emoji_object(s3_key: str) -> None:
    """Удалить объект из S3; сбой хранилища не должен ломать удаление записи."""
    try:
        await delete_file_async(s3_key)
    except Exception as exc:  # noqa: BLE001
        logger.warning("emoji_delete_failed", key=s3_key, error=str(exc))


# ── Коды и названия ───────────────────────────────────────────────


def normalize_name(raw: str | None) -> str:
    """Схлопнуть пробелы и проверить длину названия (2..60)."""
    name = " ".join((raw or "").split())
    if not EMOJI_MIN_NAME_LENGTH <= len(name) <= EMOJI_MAX_NAME_LENGTH:
        raise BadRequest(f"Название эмодзи должно быть от {EMOJI_MIN_NAME_LENGTH} до {EMOJI_MAX_NAME_LENGTH} символов")
    return name


def normalize_code(raw: str | None) -> str:
    """Привести код к нижнему регистру и проверить формат ``[a-z0-9_]{2,32}``."""
    code = (raw or "").strip().lower()
    if not EMOJI_CODE_PATTERN.fullmatch(code):
        raise BadRequest(CODE_HINT)
    return code


def slugify_name(name: str) -> str:
    """Кандидат в код из названия: латиница, цифры и подчёркивания."""
    transliterated = "".join(_TRANSLIT.get(char, char) for char in name.lower())
    slug = re.sub(r"[^a-z0-9]+", "_", transliterated).strip("_")
    return slug[:32].strip("_")


async def _code_exists(session: AsyncSession, code: str, *, exclude_id: uuid.UUID | None = None) -> bool:
    stmt = select(CustomEmoji.id).where(CustomEmoji.code == code)
    if exclude_id is not None:
        stmt = stmt.where(CustomEmoji.id != exclude_id)
    return (await session.execute(stmt)).first() is not None


async def generate_code(session: AsyncSession, name: str) -> str:
    """Свободный код из названия, а если он невалиден или занят — ``emoji_<n>``."""
    slug = slugify_name(name)
    if EMOJI_CODE_PATTERN.fullmatch(slug) and not await _code_exists(session, slug):
        return slug

    index = 1
    while await _code_exists(session, f"emoji_{index}"):
        index += 1
    return f"emoji_{index}"


# ── Чтение каталога ───────────────────────────────────────────────


def emoji_read(item: CustomEmoji) -> EmojiRead:
    return EmojiRead(
        id=str(item.id),
        code=item.code,
        name=item.name,
        url=build_emoji_url(item.s3_key),
    )


def admin_emoji_read(item: CustomEmoji) -> AdminEmojiRead:
    return AdminEmojiRead(
        id=str(item.id),
        code=item.code,
        name=item.name,
        url=build_emoji_url(item.s3_key),
        is_active=item.is_active,
        sort_order=item.sort_order,
        size=item.size,
        mime_type=item.mime_type,
        created_at=item.created_at,
    )


def _ordered(stmt):
    # Одинаковый sort_order разводим по названию, затем по id — порядок
    # каталога не «прыгает» между запросами.
    return stmt.order_by(
        CustomEmoji.sort_order.asc(),
        func.lower(CustomEmoji.name).asc(),
        CustomEmoji.name.asc(),
        CustomEmoji.id.asc(),
    )


async def list_active(session: AsyncSession) -> list[EmojiRead]:
    """Каталог для чата: только включённые эмодзи."""
    rows = await session.execute(_ordered(select(CustomEmoji).where(CustomEmoji.is_active.is_(True))))
    return [emoji_read(item) for item in rows.scalars().all()]


async def list_all(session: AsyncSession) -> list[AdminEmojiRead]:
    """Каталог для админки: все эмодзи, включая выключенные."""
    rows = await session.execute(_ordered(select(CustomEmoji)))
    return [admin_emoji_read(item) for item in rows.scalars().all()]


async def get_emoji_or_404(session: AsyncSession, emoji_id: uuid.UUID) -> CustomEmoji:
    item = await session.get(CustomEmoji, emoji_id)
    if item is None:
        raise NotFound("Эмодзи не найден")
    return item


# ── Изменения ─────────────────────────────────────────────────────


async def create_emoji(
    session: AsyncSession,
    actor: User,
    *,
    file: UploadFile,
    name: str | None,
    code: str | None,
) -> AdminEmojiRead:
    """Загрузить картинку и создать эмодзи. Картинка проверяется до S3."""
    clean_name = normalize_name(name)
    data, extension, mime_type = await read_emoji_upload(file)

    if (code or "").strip():
        emoji_code = normalize_code(code)
        if await _code_exists(session, emoji_code):
            raise Conflict(DUPLICATE_CODE_MESSAGE, code="DUPLICATE_EMOJI_CODE")
    else:
        emoji_code = await generate_code(session, clean_name)

    s3_key = await store_emoji(data, extension, mime_type)
    item = CustomEmoji(
        code=emoji_code,
        name=clean_name,
        s3_key=s3_key,
        mime_type=mime_type,
        size=len(data),
        is_active=True,
        sort_order=0,
        created_by=actor.id,
    )
    session.add(item)
    try:
        await session.flush()
        # created_at/updated_at рождаются в БД; читаем их, чтобы отдать в ответе.
        await session.refresh(item)
    except IntegrityError as exc:
        # Гонка двух админов на один код: строку не создали — картинку убираем.
        await session.rollback()
        await remove_emoji_object(s3_key)
        raise Conflict(DUPLICATE_CODE_MESSAGE, code="DUPLICATE_EMOJI_CODE") from exc
    except Exception:
        await session.rollback()
        await remove_emoji_object(s3_key)
        raise

    logger.info("emoji_created", emoji_id=str(item.id), code=item.code)
    return admin_emoji_read(item)


async def update_emoji(session: AsyncSession, emoji_id: uuid.UUID, data: EmojiUpdate) -> AdminEmojiRead:
    item = await get_emoji_or_404(session, emoji_id)
    changes = data.model_dump(exclude_unset=True)

    if "name" in changes:
        item.name = normalize_name(changes["name"])
    if "code" in changes:
        new_code = normalize_code(changes["code"])
        if new_code != item.code and await _code_exists(session, new_code, exclude_id=item.id):
            raise Conflict(DUPLICATE_CODE_MESSAGE, code="DUPLICATE_EMOJI_CODE")
        item.code = new_code
    if changes.get("is_active") is not None:
        item.is_active = bool(changes["is_active"])
    if changes.get("sort_order") is not None:
        item.sort_order = int(changes["sort_order"])

    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise Conflict(DUPLICATE_CODE_MESSAGE, code="DUPLICATE_EMOJI_CODE") from exc

    return admin_emoji_read(item)


async def remove_emoji(session: AsyncSession, emoji_id: uuid.UUID) -> None:
    """Удалить запись и её картинку."""
    item = await get_emoji_or_404(session, emoji_id)
    s3_key = item.s3_key
    await session.delete(item)
    await session.flush()
    await remove_emoji_object(s3_key)
    logger.info("emoji_deleted", emoji_id=str(emoji_id))
