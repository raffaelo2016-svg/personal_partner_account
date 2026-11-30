import uuid

import structlog
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFound
from app.models.notification import Notification
from app.schemas.notification import NotificationRead

logger = structlog.get_logger()

# Этап 4 персонализации: тип уведомления о сообщении партнёра в чате.
# Одна непрочитанная строка на пару «пользователь + комната» — маркер
# непрочитанного для бейджа в панели администратора.
CHAT_MESSAGE_NOTIFICATION_TYPE = "chat_message"


def _notif_to_read(n: Notification) -> NotificationRead:
    return NotificationRead(
        id=str(n.id),
        user_id=str(n.user_id),
        type=n.type,
        title=n.title,
        message=n.message,
        is_read=n.is_read,
        link=n.link,
        created_at=n.created_at,
    )


async def create_notification(
    session: AsyncSession,
    *,
    user_id: str,
    notif_type: str,
    title: str,
    message: str,
    link: str | None = None,
    chat_room_id: str | None = None,
) -> Notification:
    notif = Notification(
        user_id=user_id,
        type=notif_type,
        title=title,
        message=message,
        link=link,
        chat_room_id=chat_room_id,
    )
    session.add(notif)
    await session.flush()
    logger.info("notification_created", user_id=user_id, type=notif_type)
    return notif


async def list_notifications(
    session: AsyncSession,
    user_id: str,
    *,
    is_read: bool | None = None,
    offset: int = 0,
    limit: int = 20,
) -> tuple[list[NotificationRead], int]:
    base = select(Notification).where(Notification.user_id == user_id)
    if is_read is not None:
        base = base.where(Notification.is_read == is_read)

    count_q = select(func.count()).select_from(base.subquery())
    total = (await session.execute(count_q)).scalar() or 0

    rows = (
        (await session.execute(base.order_by(Notification.created_at.desc()).offset(offset).limit(limit)))
        .scalars()
        .all()
    )

    return [_notif_to_read(n) for n in rows], total


async def get_unread_count(session: AsyncSession, user_id: str) -> int:
    q = select(func.count()).where(
        Notification.user_id == user_id,
        Notification.is_read.is_(False),
    )
    return (await session.execute(q)).scalar() or 0


async def mark_read(session: AsyncSession, notification_id: str, user_id: str) -> NotificationRead:
    notif = await session.get(Notification, notification_id)
    if not notif or str(notif.user_id) != user_id:
        raise NotFound("Notification not found")
    notif.is_read = True
    await session.flush()
    return _notif_to_read(notif)


async def mark_all_read(session: AsyncSession, user_id: str) -> int:
    result = await session.execute(
        update(Notification)
        .where(Notification.user_id == user_id, Notification.is_read.is_(False))
        .values(is_read=True)
    )
    count = result.rowcount  # type: ignore[attr-defined]
    if count:
        logger.info("notifications_all_marked_read", user_id=user_id, count=count)
    return count


# ── Уведомления чата (персонализация, этап 4) ───────────────────────


async def upsert_chat_notification(
    session: AsyncSession,
    *,
    user_id: str,
    room_id: str,
    title: str,
    message: str,
    link: str,
) -> Notification:
    """Создать или обновить одно непрочитанное уведомление о комнате.

    Пока уведомление не прочитано, очередное сообщение в той же комнате
    обновляет заголовок и текст вместо создания новой строки: иначе бейдж
    и колокольчик росли бы с каждым сообщением.
    """
    existing = (
        await session.execute(
            select(Notification)
            .where(
                Notification.user_id == user_id,
                Notification.type == CHAT_MESSAGE_NOTIFICATION_TYPE,
                Notification.chat_room_id == room_id,
                Notification.is_read.is_(False),
            )
            .order_by(Notification.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if existing is not None:
        existing.title = title
        existing.message = message
        existing.link = link
        await session.flush()
        return existing

    return await create_notification(
        session,
        user_id=user_id,
        notif_type=CHAT_MESSAGE_NOTIFICATION_TYPE,
        title=title,
        message=message,
        link=link,
        chat_room_id=room_id,
    )


async def count_unread_chat_notifications(session: AsyncSession, user_id: str) -> int:
    """Сколько непрочитанных уведомлений чата у этого администратора."""
    q = select(func.count()).where(
        Notification.user_id == user_id,
        Notification.type == CHAT_MESSAGE_NOTIFICATION_TYPE,
        Notification.is_read.is_(False),
    )
    return (await session.execute(q)).scalar() or 0


async def unread_chat_counts_by_room(
    session: AsyncSession,
    user_id: str,
    room_ids: list[uuid.UUID | str],
) -> dict[str, int]:
    """Непрочитанные уведомления чата по комнатам — для списка чатов.

    Счётчик свой у каждого зрителя, поэтому без ``user_id`` его не посчитать.
    """
    if not room_ids:
        return {}
    rows = (
        await session.execute(
            select(Notification.chat_room_id, func.count())
            .where(
                Notification.user_id == user_id,
                Notification.type == CHAT_MESSAGE_NOTIFICATION_TYPE,
                Notification.chat_room_id.in_(room_ids),
                Notification.is_read.is_(False),
            )
            .group_by(Notification.chat_room_id)
        )
    ).all()
    return {str(room_id): int(count) for room_id, count in rows}


async def mark_chat_room_notifications_read(session: AsyncSession, user_id: str, room_id: str) -> int:
    """Отметить уведомления чата этого пользователя по комнате прочитанными."""
    result = await session.execute(
        update(Notification)
        .where(
            Notification.user_id == user_id,
            Notification.type == CHAT_MESSAGE_NOTIFICATION_TYPE,
            Notification.chat_room_id == room_id,
            Notification.is_read.is_(False),
        )
        .values(is_read=True)
    )
    count = result.rowcount  # type: ignore[attr-defined]
    if count:
        logger.info("chat_notifications_marked_read", user_id=user_id, room_id=room_id, count=count)
    return count
