"""Реакции на сообщения чата кабинета.

Реакция — одна строка на пару «сообщение + пользователь + эмодзи».
Текст сообщения не меняется: эмодзи лежит отдельной записью, поэтому
одно и то же сообщение может собрать разные реакции от разных людей.

Эмодзи бывает двух видов:

* unicode-глиф (``👍``, ``❤️``, составные последовательности через ZWJ);
* код кастомного эмодзи URITECH в виде ``:code:`` — код должен
  существовать в каталоге и быть включённым.

Реакции — исключительно кабинетная механика: в Bitrix они не уходят.
"""

from __future__ import annotations

import re
import unicodedata
import uuid

import structlog
from sqlalchemy import false, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, Forbidden, NotFound
from app.models.chat import ChatMessage, ChatMessageReaction, ChatRoom
from app.models.emoji import CustomEmoji
from app.models.partner import Partner
from app.models.user import User
from app.schemas.chat import ChatReactionRead

logger = structlog.get_logger()

#: Сколько кодовых точек допускаем в unicode-эмодзи. Семья из четырёх
#: человек через ZWJ — 7 точек, так что 8 хватает с запасом.
MAX_UNICODE_CODE_POINTS = 8

#: Сколько разных реакций один пользователь может поставить сообщению.
MAX_REACTIONS_PER_USER_PER_MESSAGE = 20

#: Ширина колонки ``emoji`` — длиннее всё равно не сохранить.
MAX_EMOJI_LENGTH = 40

#: Код кастомного эмодзи: ``:fire:``, ``:emoji_1:``.
CUSTOM_EMOJI_PATTERN = re.compile(r"^:([a-z0-9_]{2,32}):$")

#: ZWJ склеивает составные эмодзи (👨‍👩‍👧‍👦). Формально это формат-символ
#: (категория Cf), поэтому разрешаем его отдельно.
_ZWJ = "\u200d"

INVALID_EMOJI_MESSAGE = "Некорректный эмодзи"
UNKNOWN_CUSTOM_EMOJI_MESSAGE = "Эмодзи не найден в наборе"
REACTION_LIMIT_MESSAGE = f"На одно сообщение можно поставить не больше {MAX_REACTIONS_PER_USER_PER_MESSAGE} реакций"

STAFF_ROLES = frozenset({"admin", "super_admin"})


def _as_uuid(value: str | uuid.UUID | None) -> uuid.UUID | None:
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except (AttributeError, TypeError, ValueError):
        return None


def _message_uuid(message_id: str | uuid.UUID) -> uuid.UUID:
    """Разобрать id сообщения; невалидный id — это «не найдено», а не 500."""
    parsed = _as_uuid(message_id)
    if parsed is None:
        raise NotFound("Message not found")
    return parsed


def is_custom_emoji(value: str) -> bool:
    """Похоже ли значение на код кастомного эмодзи (``:code:``)."""
    return value.startswith(":") or value.endswith(":")


def is_valid_unicode_emoji(value: str) -> bool:
    """Проверить unicode-эмодзи: 1..8 кодовых точек и никакой «обычный текст».

    Отсекаем пустые строки, пробелы, управляющие и разделительные символы,
    а также чистый ASCII: слово «hello» или цифра реакцией не считаются.
    ZWJ, вариационные селекторы и комбинирующие знаки допустимы, но сами
    по себе (без базового символа) реакцией не являются.
    """
    if not value or len(value) > MAX_UNICODE_CODE_POINTS:
        return False
    if value.isascii():
        return False
    has_base = False
    for char in value:
        category = unicodedata.category(char)
        if char == _ZWJ or category in {"Mn", "Me"}:
            continue
        if char.isspace() or category[0] in {"C", "Z"}:
            return False
        has_base = True
    return has_base


async def resolve_emoji(session: AsyncSession, raw: str | None) -> str:
    """Нормализовать и проверить эмодзи; невалидный — ``BadRequest`` (400).

    Возвращает то, что попадёт в БД: unicode-глиф как есть либо ``:code:``
    кастомного эмодзи (код проверяется по активному каталогу).
    """
    value = (raw or "").strip()
    if not value or len(value) > MAX_EMOJI_LENGTH:
        raise BadRequest(INVALID_EMOJI_MESSAGE)

    if is_custom_emoji(value):
        match = CUSTOM_EMOJI_PATTERN.fullmatch(value)
        if match is None:
            raise BadRequest(INVALID_EMOJI_MESSAGE)
        code = match.group(1)
        active = (
            await session.execute(
                select(CustomEmoji.id).where(
                    CustomEmoji.code == code,
                    CustomEmoji.is_active.is_(True),
                )
            )
        ).first()
        if active is None:
            raise BadRequest(UNKNOWN_CUSTOM_EMOJI_MESSAGE)
        return value

    if not is_valid_unicode_emoji(value):
        raise BadRequest(INVALID_EMOJI_MESSAGE)
    return value


async def get_message_or_404(session: AsyncSession, message_id: str | uuid.UUID) -> ChatMessage:
    """Сообщение по id; удалённое сообщение для реакций недоступно."""
    message = await session.get(ChatMessage, _message_uuid(message_id))
    if message is None or message.deleted_at is not None:
        raise NotFound("Message not found")
    return message


async def ensure_can_react(session: AsyncSession, message: ChatMessage, user: User) -> ChatRoom:
    """Проверить доступ к комнате сообщения.

    Партнёр — только в своей комнате; админ и супер-админ — только в
    служебных комнатах (``admin``, ``tech_support``). Остальные роли
    реакций не ставят.
    """
    room = await session.get(ChatRoom, message.room_id)
    if room is None:
        raise NotFound("Chat room not found")

    # Константы комнат живут в chat_service; импорт ленивый, чтобы не
    # получить цикл (chat_service сам импортирует этот модуль).
    from app.services.chat_service import STAFF_ROOM_TYPES

    if user.role in STAFF_ROLES:
        if room.type not in STAFF_ROOM_TYPES:
            raise Forbidden("Access denied")
        return room

    partner = (await session.execute(select(Partner).where(Partner.user_id == user.id))).scalar_one_or_none()
    if partner is None or str(partner.id) != str(room.partner_id):
        raise Forbidden("Access denied")
    return room


def _aggregate_stmt(message_ids: list[uuid.UUID], viewer_id: uuid.UUID | None):
    me_expr = func.bool_or(ChatMessageReaction.user_id == viewer_id) if viewer_id is not None else false()
    return (
        select(
            ChatMessageReaction.message_id,
            ChatMessageReaction.emoji,
            func.count().label("count"),
            func.min(ChatMessageReaction.created_at).label("first_at"),
            me_expr.label("me"),
        )
        .where(ChatMessageReaction.message_id.in_(message_ids))
        .group_by(ChatMessageReaction.message_id, ChatMessageReaction.emoji)
        # Порядок как в контракте: сначала самые популярные, при равенстве —
        # те, что поставили раньше, затем по эмодзи для детерминизма.
        .order_by(
            ChatMessageReaction.message_id.asc(),
            func.count().desc(),
            func.min(ChatMessageReaction.created_at).asc(),
            ChatMessageReaction.emoji.asc(),
        )
    )


async def reactions_for_messages(
    session: AsyncSession,
    message_ids: list[uuid.UUID | str],
    viewer_id: str | uuid.UUID | None = None,
) -> dict[str, list[ChatReactionRead]]:
    """Сводка реакций сразу для списка сообщений — один запрос на страницу."""
    ids = [parsed for parsed in (_as_uuid(message_id) for message_id in message_ids) if parsed is not None]
    if not ids:
        return {}

    rows = (await session.execute(_aggregate_stmt(ids, _as_uuid(viewer_id)))).all()
    grouped: dict[str, list[ChatReactionRead]] = {}
    for row in rows:
        grouped.setdefault(str(row.message_id), []).append(
            ChatReactionRead(emoji=row.emoji, count=row.count, me=bool(row.me))
        )
    return grouped


async def reactions_for_message(
    session: AsyncSession,
    message_id: str | uuid.UUID,
    viewer_id: str | uuid.UUID | None = None,
) -> list[ChatReactionRead]:
    """Сводка реакций одного сообщения."""
    grouped = await reactions_for_messages(session, [message_id], viewer_id)
    return grouped.get(str(_as_uuid(message_id)), [])


async def _distinct_reactions_of_user(
    session: AsyncSession,
    message_id: uuid.UUID,
    user_id: uuid.UUID,
) -> int:
    stmt = (
        select(func.count())
        .select_from(ChatMessageReaction)
        .where(
            ChatMessageReaction.message_id == message_id,
            ChatMessageReaction.user_id == user_id,
        )
    )
    return (await session.execute(stmt)).scalar() or 0


async def toggle_reaction(
    session: AsyncSession,
    message_id: str | uuid.UUID,
    user: User,
    raw_emoji: str | None,
) -> tuple[ChatRoom, str, list[ChatReactionRead]]:
    """Поставить или снять реакцию — в зависимости от текущего состояния.

    Возвращает комнату (для WS-рассылки), id сообщения и актуальную сводку
    реакций глазами автора действия.
    """
    message = await get_message_or_404(session, message_id)
    room = await ensure_can_react(session, message, user)
    emoji = await resolve_emoji(session, raw_emoji)

    existing = (
        await session.execute(
            select(ChatMessageReaction).where(
                ChatMessageReaction.message_id == message.id,
                ChatMessageReaction.user_id == user.id,
                ChatMessageReaction.emoji == emoji,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        await session.delete(existing)
        await session.flush()
        action = "removed"
    else:
        if await _distinct_reactions_of_user(session, message.id, user.id) >= MAX_REACTIONS_PER_USER_PER_MESSAGE:
            raise BadRequest(REACTION_LIMIT_MESSAGE)
        try:
            # SAVEPOINT: два таба могут нажать одновременно. Если строка уже
            # появилась — реакция и так стоит, отдаём актуальную сводку.
            async with session.begin_nested():
                session.add(ChatMessageReaction(message_id=message.id, user_id=user.id, emoji=emoji))
                await session.flush()
        except IntegrityError:
            logger.info("chat_reaction_concurrent_toggle", message_id=str(message.id), user_id=str(user.id))
        action = "added"

    reactions = await reactions_for_message(session, message.id, user.id)
    logger.info(
        "chat_reaction_toggled",
        message_id=str(message.id),
        room_id=str(room.id),
        user_id=str(user.id),
        emoji=emoji,
        action=action,
    )
    return room, str(message.id), reactions
