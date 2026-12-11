import html
import uuid
from datetime import UTC, datetime

import structlog
from fastapi import UploadFile
from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, FileTooLarge, Forbidden, NotFound, UnsupportedFileType
from app.models.chat import ChatMessage, ChatMessageEvent, ChatRoom, ChatRoomReadState
from app.models.partner import Partner
from app.models.user import User
from app.schemas.chat import (
    ChatMessageEventRead,
    ChatMessageRead,
    ChatMessageReplyCreate,
    ChatMessageReplyRead,
    ChatReactionRead,
    ChatRoomRead,
)
from app.services.avatar_service import build_avatar_url
from app.services.chat_reactions import reactions_for_messages
from app.services.chat_reply import author_label, prepare_offsets, prepare_snippet
from app.services.notification_service import upsert_chat_notification
from app.services.s3_service import (
    delete_file_async,
    download_file_async,
    get_presigned_url,
    upload_file_async,
)
from app.validation.files import (
    ALLOWED_EXTENSIONS,
    ALLOWED_MIME_TYPES,
    MAX_FILE_SIZE_BYTES,
    file_extension,
    has_valid_signature,
    max_file_size_for_filename,
    normalize_mime_type,
)

logger = structlog.get_logger()

ROOM_TYPES = ["admin", "tech_support", "arbitration_manager", "assistant", "ai_assistant"]
STAFF_ROOM_TYPES = {"admin", "tech_support"}
ADMIN_ROLES = ("admin", "super_admin")
CHAT_UPLOAD_MAX_SIZE_MB = MAX_FILE_SIZE_BYTES // (1024 * 1024)
CHAT_ALLOWED_EXTENSIONS = ALLOWED_EXTENSIONS
CHAT_ALLOWED_MIME_TYPES = ALLOWED_MIME_TYPES


def _msg_to_read(
    m: ChatMessage,
    *,
    sender_name: str | None = None,
    sender_avatar_url: str | None = None,
    reactions: list[ChatReactionRead] | None = None,
    reply: ChatMessageReplyRead | None = None,
) -> ChatMessageRead:
    return ChatMessageRead(
        id=str(m.id),
        room_id=str(m.room_id),
        sender_id=str(m.sender_id) if m.sender_id else None,
        sender_type=m.sender_type,
        sender_name=sender_name,
        sender_avatar_url=sender_avatar_url,
        text=m.text,
        delivery_status=m.delivery_status,
        bitrix_sync_status=m.bitrix_sync_status,
        bitrix_sync_error_code=m.bitrix_sync_error_code,
        bitrix_message_id=m.bitrix_message_id,
        attachment_url=get_presigned_url(m.attachment_s3_key) if m.attachment_s3_key else None,
        attachment_filename=m.attachment_filename,
        attachment_size=m.attachment_size,
        attachment_mime_type=m.attachment_mime_type,
        created_at=m.created_at,
        deleted_at=m.deleted_at,
        reactions=reactions or [],
        reply=reply,
    )


def _reply_to_read(m: ChatMessage, *, deleted: bool) -> ChatMessageReplyRead | None:
    """Цитата для ответа API. ``None`` — сообщение ни на что не отвечает."""
    if not m.reply_author_name and not m.reply_snippet and not m.reply_attachment_filename:
        return None
    return ChatMessageReplyRead(
        message_id=str(m.reply_to_id) if m.reply_to_id else None,
        author_name=m.reply_author_name,
        snippet=m.reply_snippet,
        selection_start=m.reply_selection_start,
        selection_end=m.reply_selection_end,
        attachment_filename=m.reply_attachment_filename,
        deleted=deleted or m.reply_to_id is None,
    )


async def _reply_deleted_flags(session: AsyncSession, messages: list[ChatMessage]) -> dict[uuid.UUID, bool]:
    """Какие оригиналы цитат ещё живы — одним запросом на список сообщений."""
    reply_ids = {m.reply_to_id for m in messages if m.reply_to_id is not None}
    if not reply_ids:
        return {}
    alive_rows = await session.execute(
        select(ChatMessage.id).where(
            ChatMessage.id.in_(reply_ids),
            ChatMessage.deleted_at.is_(None),
        )
    )
    alive = {row[0] for row in alive_rows}
    return {reply_id: reply_id not in alive for reply_id in reply_ids}


async def _reply_snapshot(
    session: AsyncSession,
    room_id: str,
    reply: ChatMessageReplyCreate | None,
) -> dict:
    """Поля цитаты для нового сообщения: автор и фрагмент — снимком."""
    if reply is None:
        return {}
    try:
        reply_id = uuid.UUID(reply.message_id)
    except (ValueError, AttributeError, TypeError) as exc:
        raise BadRequest("Некорректная ссылка на сообщение") from exc

    original = await session.get(ChatMessage, reply_id)
    if original is None or str(original.room_id) != str(room_id) or original.deleted_at is not None:
        raise BadRequest("Сообщение для цитаты не найдено")

    profiles = await _sender_profiles(session, [original])
    name, _avatar = profiles.get(original.sender_id, (None, None))
    snippet = prepare_snippet(reply.snippet, html.unescape(original.text or ""))
    start, end = prepare_offsets(snippet, reply.selection_start, reply.selection_end)
    return {
        "reply_to_id": original.id,
        "reply_author_name": (name or author_label(original.sender_type))[:255],
        "reply_snippet": html.escape(snippet, quote=True),
        "reply_selection_start": start,
        "reply_selection_end": end,
        "reply_attachment_filename": original.attachment_filename,
    }


def _last_message_text(text: str | None, attachment_filename: str | None) -> str:
    if text:
        return text
    if attachment_filename:
        return f"Файл: {attachment_filename}"
    return "Файл"


def _squeeze(value: str | None) -> str | None:
    return " ".join((value or "").split()).strip() or None


async def _admin_recipient_ids(session: AsyncSession, partner: Partner | None) -> list[uuid.UUID]:
    """Кому адресовать уведомление о сообщении партнёра в admin-комнате.

    Сначала персональный администратор партнёра. Если он не назначен,
    неактивен или больше не администратор — только суперадмины: чат
    незакреплённого партнёра обычным админам не показывается.
    """
    if partner is not None and partner.manager_user_id is not None:
        manager = await session.get(User, partner.manager_user_id)
        if manager is not None and manager.is_active and manager.role in ADMIN_ROLES:
            return [manager.id]

    rows = await session.execute(select(User.id).where(User.role == "super_admin", User.is_active.is_(True)))
    return list(rows.scalars().all())


async def ensure_staff_room_access(
    session: AsyncSession,
    room: ChatRoom,
    viewer: User,
) -> None:
    """Проверить, что сотрудник вправе открыть служебную комнату.

    Суперадмин видит все комнаты. Обычный администратор — только admin-чаты
    партнёров, закреплённых за ним. Техподдержка доступна только суперадмину.
    """
    if viewer.role == "super_admin":
        return
    if room.type == "admin":
        partner = await session.get(Partner, room.partner_id)
        if partner is not None and partner.manager_user_id == viewer.id:
            return
    raise Forbidden("Access denied")


def _chat_notification_preview(message: ChatMessage) -> str:
    preview = _squeeze(_last_message_text(message.text, message.attachment_filename)) or "Новое сообщение"
    if len(preview) > 160:
        preview = preview[:159].rstrip() + "…"
    return preview


async def unread_chat_room_counts(
    session: AsyncSession,
    user_id: uuid.UUID,
    room_ids: list[uuid.UUID],
) -> dict[str, int]:
    """Непрочитанные сообщения партнёров по комнатам для конкретного сотрудника.

    Считаем по сообщениям, а не по уведомлениям: так счётчик показывает
    реальное число новых реплик и работает у любого админа, включая
    суперадмина, которому уведомления не адресуются.
    """
    if not room_ids:
        return {}

    read_state = (
        select(ChatRoomReadState.room_id, ChatRoomReadState.last_read_at)
        .where(ChatRoomReadState.user_id == user_id)
        .subquery()
    )
    query = (
        select(ChatMessage.room_id, func.count().label("cnt"))
        .outerjoin(read_state, read_state.c.room_id == ChatMessage.room_id)
        .where(
            ChatMessage.room_id.in_(room_ids),
            ChatMessage.sender_type == "user",
            ChatMessage.deleted_at.is_(None),
            or_(
                read_state.c.last_read_at.is_(None),
                ChatMessage.created_at > read_state.c.last_read_at,
            ),
        )
        .group_by(ChatMessage.room_id)
    )
    rows = (await session.execute(query)).all()
    return {str(room_id): int(count) for room_id, count in rows}


async def mark_chat_room_read(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    room_id: uuid.UUID | str,
) -> None:
    """Запомнить, что сотрудник открыл комнату: его счётчик обнулится."""
    room_uuid = uuid.UUID(str(room_id))
    now = datetime.now(UTC)
    values = {
        "id": uuid.uuid4(),
        "user_id": user_id,
        "room_id": room_uuid,
        "last_read_at": now,
    }
    dialect_name = session.get_bind().dialect.name
    if dialect_name == "postgresql":
        statement = pg_insert(ChatRoomReadState).values(**values)
        statement = statement.on_conflict_do_update(
            index_elements=[ChatRoomReadState.user_id, ChatRoomReadState.room_id],
            set_={"last_read_at": statement.excluded.last_read_at},
        )
        await session.execute(statement)
    elif dialect_name == "sqlite":
        statement = sqlite_insert(ChatRoomReadState).values(**values)
        statement = statement.on_conflict_do_update(
            index_elements=[ChatRoomReadState.user_id, ChatRoomReadState.room_id],
            set_={"last_read_at": statement.excluded.last_read_at},
        )
        await session.execute(statement)
    else:
        state = (
            await session.execute(
                select(ChatRoomReadState).where(
                    ChatRoomReadState.room_id == room_uuid,
                    ChatRoomReadState.user_id == user_id,
                )
            )
        ).scalar_one_or_none()
        if state is None:
            session.add(ChatRoomReadState(**values))
        else:
            state.last_read_at = now
        await session.flush()


async def _notify_admins_about_partner_message(
    session: AsyncSession,
    room: ChatRoom,
    message: ChatMessage,
) -> None:
    """Одно непрочитанное уведомление на адресата, без писем в Bitrix."""
    partner = await session.get(Partner, room.partner_id)
    recipients = await _admin_recipient_ids(session, partner)
    if not recipients:
        return

    company = _squeeze(partner.company_name) if partner is not None else None
    title = f"Новое сообщение от {company}" if company else "Новое сообщение от партнёра"
    preview = _chat_notification_preview(message)
    link = f"/admin/chat?room={room.id}"

    for user_id in recipients:
        if str(user_id) == str(message.sender_id):
            continue
        await upsert_chat_notification(
            session,
            user_id=str(user_id),
            room_id=str(room.id),
            title=title[:255],
            message=preview,
            link=link,
        )


async def _sender_profiles(session: AsyncSession, messages: list[ChatMessage]) -> dict:
    """Имена и аватары авторов пачкой — один запрос на список сообщений.

    У партнёра ФИО часто пустое, поэтому подписью служит имя руководителя
    или название компании из карточки партнёра.
    """
    sender_ids = {m.sender_id for m in messages if m.sender_id is not None}
    if not sender_ids:
        return {}

    rows = (
        await session.execute(
            select(
                User.id,
                User.full_name,
                User.avatar_key,
                Partner.director_name,
                Partner.company_name,
            )
            .outerjoin(Partner, Partner.user_id == User.id)
            .where(User.id.in_(sender_ids))
        )
    ).all()

    profiles: dict = {}
    for row in rows:
        name = _squeeze(row.full_name) or _squeeze(row.director_name) or _squeeze(row.company_name)
        profiles[row.id] = (name, build_avatar_url(row.avatar_key))
    return profiles


async def _messages_to_read(
    session: AsyncSession,
    messages: list[ChatMessage],
    viewer_id: str | None = None,
) -> list[ChatMessageRead]:
    """Собрать сообщения для ответа: авторы и реакции — пачкой.

    ``viewer_id`` нужен, чтобы флаг ``me`` у реакций считался именно для
    того, кто запросил список.
    """
    profiles = await _sender_profiles(session, messages)
    reactions = await reactions_for_messages(session, [message.id for message in messages], viewer_id)
    reply_deleted = await _reply_deleted_flags(session, messages)
    result = []
    for message in messages:
        name, avatar_url = profiles.get(message.sender_id, (None, None))
        result.append(
            _msg_to_read(
                message,
                sender_name=name,
                sender_avatar_url=avatar_url,
                reactions=reactions.get(str(message.id), []),
                reply=_reply_to_read(
                    message,
                    deleted=reply_deleted.get(message.reply_to_id, False) if message.reply_to_id else True,
                ),
            )
        )
    return result


async def upload_chat_file(file: UploadFile) -> tuple[str, str, int, str]:
    if not file.filename:
        raise BadRequest("No filename")

    ext = file_extension(file.filename)
    if ext not in CHAT_ALLOWED_EXTENSIONS:
        raise UnsupportedFileType()

    content_type = normalize_mime_type(file.filename, file.content_type)
    if content_type is None:
        raise UnsupportedFileType()

    max_size = max_file_size_for_filename(file.filename)
    data = await file.read(max_size + 1)
    if len(data) > max_size:
        raise FileTooLarge()
    if ext == ".mp3" and not has_valid_signature(data, ext):
        raise UnsupportedFileType()

    s3_key = await upload_file_async(data, file.filename, content_type)
    return s3_key, file.filename, len(data), content_type


async def _load_attachment_message(session: AsyncSession, message_id: str) -> ChatMessage:
    """Сообщение с файлом: живое, с вложением и разборчивым id.

    Скачивание идёт через API, а не по ссылке в хранилище, поэтому все
    проверки собраны здесь: иначе появился бы обходной путь к чужому файлу.
    """
    try:
        parsed_id = uuid.UUID(message_id)
    except (ValueError, AttributeError, TypeError) as exc:
        raise NotFound("Файл не найден") from exc

    message = await session.get(ChatMessage, parsed_id)
    if message is None or message.deleted_at is not None or not message.attachment_s3_key:
        raise NotFound("Файл не найден")
    return message


def _attachment_filename(message: ChatMessage) -> str:
    """Имя для сохранения: без путей и служебных символов, с запасным вариантом."""
    raw = (message.attachment_filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    cleaned = "".join(ch for ch in raw if ch.isprintable()).strip()
    return cleaned or "document"


async def _attachment_bytes(message: ChatMessage) -> tuple[bytes, str, str]:
    data = await download_file_async(message.attachment_s3_key or "")
    return data, _attachment_filename(message), message.attachment_mime_type or "application/octet-stream"


async def download_partner_attachment(
    session: AsyncSession,
    message_id: str,
    *,
    partner_id: str,
) -> tuple[bytes, str, str]:
    """Файл из чата партнёра: только из комнат этого партнёра."""
    message = await _load_attachment_message(session, message_id)
    room = await session.get(ChatRoom, message.room_id)
    if room is None or str(room.partner_id) != str(partner_id):
        raise Forbidden("Access denied")
    return await _attachment_bytes(message)


async def download_admin_attachment(
    session: AsyncSession,
    message_id: str,
    *,
    viewer: User,
) -> tuple[bytes, str, str]:
    """Файл из чата глазами сотрудника: служебные комнаты и его партнёры."""
    message = await _load_attachment_message(session, message_id)
    room = await session.get(ChatRoom, message.room_id)
    if room is None or room.type not in STAFF_ROOM_TYPES:
        raise NotFound("Файл не найден")
    await ensure_staff_room_access(session, room, viewer)
    return await _attachment_bytes(message)


async def ensure_rooms_for_partner(session: AsyncSession, partner_id: str) -> list[ChatRoom]:
    existing = await session.execute(select(ChatRoom).where(ChatRoom.partner_id == partner_id))
    rooms = list(existing.scalars().all())
    existing_types = {r.type for r in rooms}

    created = []
    for rt in ROOM_TYPES:
        if rt not in existing_types:
            room = ChatRoom(partner_id=partner_id, type=rt)
            session.add(room)
            rooms.append(room)
            created.append(rt)

    await session.flush()
    if created:
        logger.info("chat_rooms_created", partner_id=partner_id, types=created)
    return rooms


async def list_rooms(session: AsyncSession, partner_id: str) -> list[ChatRoomRead]:
    rooms = await ensure_rooms_for_partner(session, partner_id)
    room_ids = [room.id for room in rooms]

    # Один запрос: last_message per room
    last_msg_sub = (
        select(
            ChatMessage.room_id,
            ChatMessage.text,
            ChatMessage.attachment_filename,
            func.row_number()
            .over(
                partition_by=ChatMessage.room_id,
                order_by=ChatMessage.created_at.desc(),
            )
            .label("rn"),
        )
        .where(ChatMessage.room_id.in_(room_ids), ChatMessage.deleted_at.is_(None))
        .subquery()
    )
    last_msgs_q = select(last_msg_sub.c.room_id, last_msg_sub.c.text, last_msg_sub.c.attachment_filename).where(
        last_msg_sub.c.rn == 1
    )
    last_msgs = {
        str(r.room_id): _last_message_text(r.text, r.attachment_filename)
        for r in (await session.execute(last_msgs_q)).all()
    }

    # Один запрос: unread count per room
    unread_q = (
        select(ChatMessage.room_id, func.count().label("cnt"))
        .where(
            ChatMessage.room_id.in_(room_ids),
            ChatMessage.sender_type != "user",
            ChatMessage.delivery_status != "read",
            ChatMessage.deleted_at.is_(None),
        )
        .group_by(ChatMessage.room_id)
    )
    unreads = {str(r.room_id): r.cnt for r in (await session.execute(unread_q)).all()}

    return [
        ChatRoomRead(
            id=str(room.id),
            partner_id=str(room.partner_id),
            type=room.type,
            created_at=room.created_at,
            last_message=last_msgs.get(str(room.id)),
            unread_count=unreads.get(str(room.id), 0),
        )
        for room in rooms
    ]


async def get_messages(
    session: AsyncSession,
    room_id: str,
    partner_id: str,
    *,
    limit: int = 50,
    before: str | None = None,
    viewer_id: str | None = None,
) -> list[ChatMessageRead]:
    room = await session.get(ChatRoom, room_id)
    if not room:
        raise NotFound("Chat room not found")
    if str(room.partner_id) != partner_id:
        raise Forbidden("Access denied")

    q = select(ChatMessage).where(ChatMessage.room_id == room_id, ChatMessage.deleted_at.is_(None))
    if before:
        ref = await session.get(ChatMessage, before)
        if ref:
            q = q.where(ChatMessage.created_at < ref.created_at)

    q = q.order_by(ChatMessage.created_at.desc()).limit(limit)
    rows = (await session.execute(q)).scalars().all()
    return await _messages_to_read(session, list(reversed(rows)), viewer_id)


async def send_message(
    session: AsyncSession,
    room_id: str,
    sender_id: str,
    sender_type: str,
    text: str,
    *,
    partner_id: str | None = None,
    attachment_s3_key: str | None = None,
    attachment_filename: str | None = None,
    attachment_size: int | None = None,
    attachment_mime_type: str | None = None,
    reply: ChatMessageReplyCreate | None = None,
    sync_to_bitrix: bool = True,
    viewer: User | None = None,
) -> ChatMessageRead:
    room = await session.get(ChatRoom, room_id)
    if not room:
        raise NotFound("Chat room not found")
    if partner_id and str(room.partner_id) != partner_id:
        raise Forbidden("Access denied")
    if sender_type == "admin":
        if room.type not in STAFF_ROOM_TYPES or viewer is None:
            raise Forbidden("Access denied")
        await ensure_staff_room_access(session, room, viewer)

    # Цитата проверяется до создания сообщения: чужой или удалённый оригинал
    # отклоняем целиком, чтобы не отправить половину ответа.
    reply_fields = await _reply_snapshot(session, room_id, reply)

    msg = ChatMessage(
        room_id=room_id,
        sender_id=sender_id if sender_type != "bot" else None,
        sender_type=sender_type,
        text=text.strip() if text else "",
        attachment_s3_key=attachment_s3_key,
        attachment_filename=attachment_filename,
        attachment_size=attachment_size,
        attachment_mime_type=attachment_mime_type,
        **reply_fields,
    )
    session.add(msg)
    await session.flush()

    if sender_type == "user" and room.type == "admin":
        await _notify_admins_about_partner_message(session, room, msg)

    if sync_to_bitrix and room.type == "admin" and sender_type in {"user", "admin"}:
        from app.integrations.bitrix24.chat import schedule_chat_message

        await schedule_chat_message(session, msg, room=room)
    await session.refresh(msg)

    try:
        logger.info("chat_message_sent", room_id=room_id, sender_type=sender_type)
        return (await _messages_to_read(session, [msg], str(viewer.id) if viewer else sender_id))[0]
    except Exception:
        if attachment_s3_key:
            await delete_file_async(attachment_s3_key)
        raise


async def delete_message(
    session: AsyncSession,
    room_id: str,
    message_id: str,
    *,
    viewer: User,
) -> tuple[str, str]:
    """Мягкое удаление сообщения администратором (видно всем участникам комнаты).

    Возвращает (room_id, message_id) для WS-рассылки. Повторное удаление — no-op.
    """
    from datetime import UTC, datetime

    room = await session.get(ChatRoom, room_id)
    if not room or room.type not in STAFF_ROOM_TYPES:
        raise NotFound("Admin chat room not found")
    await ensure_staff_room_access(session, room, viewer)

    msg = await session.get(ChatMessage, message_id)
    if not msg or str(msg.room_id) != room_id:
        raise NotFound("Message not found")

    if msg.deleted_at is None:
        msg.deleted_at = datetime.now(UTC)
        await session.flush()
        logger.info("chat_message_deleted", room_id=room_id, message_id=message_id, sender_type=msg.sender_type)

    return str(msg.room_id), str(msg.id)


async def list_admin_rooms(
    session: AsyncSession,
    *,
    search: str | None = None,
    room_type: str = "admin",
    viewer: User,
) -> list[ChatRoomRead]:
    """Чаты выбранного типа, доступные сотруднику.

    Суперадмин видит все комнаты. Обычный администратор — только admin-чаты
    партнёров, закреплённых за ним; техподдержка ему недоступна.

    ``unread_count`` в admin-комнатах считается по уведомлениям текущего
    зрителя (этап 4 персонализации): у разных админов он свой. В
    tech_support уведомлений нет, поэтому там остаётся прежний счётчик
    по статусу доставки — он общий для всех админов.
    """
    from datetime import UTC
    from datetime import datetime as dt

    q = select(ChatRoom).where(ChatRoom.type == room_type)
    if viewer.role != "super_admin":
        if room_type != "admin":
            return []
        q = q.join(Partner, Partner.id == ChatRoom.partner_id).where(
            Partner.manager_user_id == viewer.id,
            Partner.deleted_at.is_(None),
        )
    rooms = list((await session.execute(q)).scalars().all())

    partner_ids = {str(r.partner_id) for r in rooms}
    partners: dict[str, Partner] = {}
    if partner_ids:
        p_rows = (await session.execute(select(Partner).where(Partner.id.in_(partner_ids)))).scalars().all()
        partners = {str(p.id): p for p in p_rows}

    # Ответственные — для подписи в панели суперадмина.
    manager_ids = {p.manager_user_id for p in partners.values() if p.manager_user_id is not None}
    manager_names: dict = {}
    if manager_ids:
        manager_rows = (
            await session.execute(select(User.id, User.full_name, User.email).where(User.id.in_(manager_ids)))
        ).all()
        manager_names = {row.id: _squeeze(row.full_name) or _squeeze(row.email) for row in manager_rows}

    # Аватары партнёров пачкой — один запрос на список комнат.
    partner_user_ids = {p.user_id for p in partners.values()}
    partner_avatars: dict = {}
    if partner_user_ids:
        avatar_rows = (
            await session.execute(select(User.id, User.avatar_key).where(User.id.in_(partner_user_ids)))
        ).all()
        partner_avatars = {row.id: build_avatar_url(row.avatar_key) for row in avatar_rows}

    if search:
        pattern = search.lower()
        rooms = [
            r
            for r in rooms
            if pattern in (partners.get(str(r.partner_id)) and partners[str(r.partner_id)].company_name or "").lower()
        ]

    room_ids = [room.id for room in rooms]

    # Один запрос: last_message + last_message_at per room
    last_msg_sub = (
        select(
            ChatMessage.room_id,
            ChatMessage.text,
            ChatMessage.attachment_filename,
            ChatMessage.created_at,
            func.row_number()
            .over(
                partition_by=ChatMessage.room_id,
                order_by=ChatMessage.created_at.desc(),
            )
            .label("rn"),
        )
        .where(ChatMessage.room_id.in_(room_ids), ChatMessage.deleted_at.is_(None))
        .subquery()
    )
    last_msgs_q = select(
        last_msg_sub.c.room_id,
        last_msg_sub.c.text,
        last_msg_sub.c.attachment_filename,
        last_msg_sub.c.created_at,
    ).where(last_msg_sub.c.rn == 1)
    last_msgs = {
        str(r.room_id): (_last_message_text(r.text, r.attachment_filename), r.created_at)
        for r in (await session.execute(last_msgs_q)).all()
    }

    # Непрочитанное по комнатам: в «Рабочих вопросах» — реальное число
    # сообщений партнёра после последнего открытия комнаты этим сотрудником.
    # В техподдержке остаётся прежний счётчик по статусу доставки.
    if room_type == "admin":
        unreads = await unread_chat_room_counts(session, viewer.id, room_ids)
    else:
        unread_q = (
            select(ChatMessage.room_id, func.count().label("cnt"))
            .where(
                ChatMessage.room_id.in_(room_ids),
                ChatMessage.sender_type == "user",
                ChatMessage.delivery_status != "read",
                ChatMessage.deleted_at.is_(None),
            )
            .group_by(ChatMessage.room_id)
        )
        unreads = {str(r.room_id): r.cnt for r in (await session.execute(unread_q)).all()}

    result = []
    for room in rooms:
        rid = str(room.id)
        lm = last_msgs.get(rid)
        p = partners.get(str(room.partner_id))
        result.append(
            ChatRoomRead(
                id=rid,
                partner_id=str(room.partner_id),
                type=room.type,
                created_at=room.created_at,
                last_message=lm[0] if lm else None,
                last_message_at=lm[1] if lm else None,
                unread_count=unreads.get(rid, 0),
                partner_name=p.company_name if p else "Партнёр",
                partner_avatar_url=partner_avatars.get(p.user_id) if p else None,
                manager_name=manager_names.get(p.manager_user_id) if p else None,
            )
        )

    # aware — ChatMessage.created_at теперь tz-aware (UTCDateTime), поэтому
    # запасной минимум тоже должен быть aware, иначе сортировка падает
    # TypeError: can't compare offset-naive and offset-aware datetimes.
    epoch = dt.min.replace(tzinfo=UTC)
    result.sort(key=lambda r: (r.unread_count > 0, r.last_message_at or epoch), reverse=True)
    return result


async def get_admin_messages(
    session: AsyncSession,
    room_id: str,
    *,
    limit: int = 50,
    before: str | None = None,
    viewer: User,
) -> list[ChatMessageRead]:
    room = await session.get(ChatRoom, room_id)
    if not room or room.type not in STAFF_ROOM_TYPES:
        raise NotFound("Admin chat room not found")
    await ensure_staff_room_access(session, room, viewer)

    q = select(ChatMessage).where(ChatMessage.room_id == room_id, ChatMessage.deleted_at.is_(None))
    if before:
        ref = await session.get(ChatMessage, before)
        if ref:
            q = q.where(ChatMessage.created_at < ref.created_at)

    q = q.order_by(ChatMessage.created_at.desc()).limit(limit)
    rows = (await session.execute(q)).scalars().all()
    return await _messages_to_read(session, list(reversed(rows)), str(viewer.id))


_LIKE_ESCAPE = "\\"
SEARCH_PAGE_SIZE = 30


def _like_pattern(term: str) -> str:
    """Шаблон LIKE для поиска подстроки.

    Пользователь ищет обычный текст, поэтому ``%`` и ``_`` в запросе должны
    остаться обычными символами, а не масками.
    """
    escaped = term.replace(_LIKE_ESCAPE, _LIKE_ESCAPE * 2)
    escaped = escaped.replace("%", f"{_LIKE_ESCAPE}%").replace("_", f"{_LIKE_ESCAPE}_")
    return f"%{escaped}%"


async def search_messages(
    session: AsyncSession,
    room_id: str,
    *,
    query: str,
    limit: int = SEARCH_PAGE_SIZE,
    offset: int = 0,
    partner_id: str | None = None,
    viewer: User | None = None,
) -> tuple[list[ChatMessageRead], int]:
    """Поиск по переписке комнаты: текст сообщений и названия файлов.

    Партнёр ищет только в своей комнате (``partner_id``), сотрудник — в
    комнате, к которой у него есть доступ (``viewer``). Возвращает страницу
    совпадений от новых к старым и их общее число по всей комнате.
    """
    room = await session.get(ChatRoom, room_id)
    if not room:
        raise NotFound("Chat room not found")
    if partner_id is not None:
        if str(room.partner_id) != partner_id:
            raise Forbidden("Access denied")
    elif viewer is not None:
        if room.type not in STAFF_ROOM_TYPES:
            raise NotFound("Admin chat room not found")
        await ensure_staff_room_access(session, room, viewer)
    else:  # pragma: no cover - вызывающий код обязан передать контекст доступа
        raise Forbidden("Access denied")

    term = query.strip()
    if not term:
        return [], 0

    pattern = _like_pattern(term)
    condition = and_(
        ChatMessage.room_id == room_id,
        ChatMessage.deleted_at.is_(None),
        or_(
            ChatMessage.text.ilike(pattern, escape=_LIKE_ESCAPE),
            ChatMessage.attachment_filename.ilike(pattern, escape=_LIKE_ESCAPE),
        ),
    )
    total = (
        await session.execute(select(func.count()).select_from(ChatMessage).where(condition))
    ).scalar_one()
    rows = (
        (
            await session.execute(
                select(ChatMessage)
                .where(condition)
                .order_by(ChatMessage.created_at.desc())
                .limit(limit)
                .offset(offset),
            )
        )
        .scalars()
        .all()
    )
    viewer_id = str(viewer.id) if viewer is not None else None
    return await _messages_to_read(session, list(reversed(rows)), viewer_id), int(total)


async def get_admin_message_events(
    session: AsyncSession,
    room_id: str,
    *,
    limit: int = 100,
    viewer: User,
) -> list[ChatMessageEventRead]:
    room = await session.get(ChatRoom, room_id)
    if not room or room.type != "admin":
        raise NotFound("Admin chat room not found")
    await ensure_staff_room_access(session, room, viewer)
    events = list(
        (
            await session.scalars(
                select(ChatMessageEvent)
                .where(ChatMessageEvent.room_id == room.id)
                .order_by(ChatMessageEvent.event_at.desc())
                .limit(limit)
            )
        ).all()
    )
    return [
        ChatMessageEventRead(
            id=str(event.id),
            room_id=str(event.room_id),
            chat_message_id=str(event.chat_message_id) if event.chat_message_id else None,
            bitrix_message_id=event.bitrix_message_id,
            event_type=event.event_type,
            actor_id=event.actor_id,
            event_at=event.event_at,
            created_at=event.created_at,
        )
        for event in events
    ]


async def mark_messages_read(
    session: AsyncSession,
    room_id: str,
    *,
    reader_role: str,
    viewer: User | None = None,
) -> int:
    """Отметить сообщения как прочитанные. admin читает user-сообщения, partner читает admin-сообщения."""
    if reader_role == "admin":
        room = await session.get(ChatRoom, room_id)
        if not room or room.type not in STAFF_ROOM_TYPES:
            raise NotFound("Admin chat room not found")
        if viewer is None:
            raise Forbidden("Access denied")
        await ensure_staff_room_access(session, room, viewer)

    sender_type_to_mark = "user" if reader_role == "admin" else "admin"
    from sqlalchemy import update

    stmt = (
        update(ChatMessage)
        .where(
            ChatMessage.room_id == room_id,
            ChatMessage.sender_type == sender_type_to_mark,
            ChatMessage.delivery_status != "read",
        )
        .values(delivery_status="read")
    )
    result = await session.execute(stmt)
    await session.flush()
    if result.rowcount:
        logger.info(
            "chat_messages_marked_read",
            room_id=room_id,
            reader_role=reader_role,
            count=result.rowcount,
        )
    return result.rowcount


async def mark_messages_delivered(session: AsyncSession, message_ids: list[str]) -> int:
    """Пометить сообщения как доставленные (sent → delivered)."""
    if not message_ids:
        return 0
    from sqlalchemy import update

    stmt = (
        update(ChatMessage)
        .where(
            ChatMessage.id.in_(message_ids),
            ChatMessage.delivery_status == "sent",
        )
        .values(delivery_status="delivered")
    )
    result = await session.execute(stmt)
    await session.flush()
    return result.rowcount


async def get_total_unread_for_partner(session: AsyncSession, partner_id: str) -> int:
    q = (
        select(func.count())
        .select_from(ChatMessage)
        .join(ChatRoom, ChatMessage.room_id == ChatRoom.id)
        .where(
            ChatRoom.type.in_(STAFF_ROOM_TYPES),
            ChatRoom.partner_id == partner_id,
            ChatMessage.sender_type == "admin",
            ChatMessage.delivery_status != "read",
            ChatMessage.deleted_at.is_(None),
        )
    )
    return (await session.execute(q)).scalar() or 0


async def get_ai_response(text: str) -> str:
    """Stub AI assistant — returns a canned response.
    In production, this would call an LLM API (OpenAI, etc.)."""
    responses = {
        "помощь": "Я готов помочь! Какой у вас вопрос по процедуре банкротства?",
        "статус": "Чтобы узнать статус клиента, перейдите в раздел 'Мои клиенты' и выберите нужного.",
        "документы": "Для генерации документов перейдите на страницу клиента и нажмите 'Документы'.",
    }
    text_lower = text.lower()
    for key, response in responses.items():
        if key in text_lower:
            return response
    return (
        "Спасибо за ваш вопрос! Я — виртуальный помощник URITECH. "
        "Могу помочь с вопросами о статусах клиентов, документах и процедуре банкротства. "
        "Уточните, пожалуйста, ваш вопрос."
    )
