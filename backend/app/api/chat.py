import html
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.ws_chat import broadcast_messages_read, broadcast_new_message, broadcast_reactions_updated
from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.user import User
from app.schemas.chat import (
    ChatMessageCreate,
    ChatMessageReactionsRead,
    ChatMessageRead,
    ChatMessageReplyCreate,
    ChatMessageSearchRead,
    ChatReactionToggle,
    ChatRoomRead,
)
from app.services.chat_reactions import toggle_reaction
from app.services.chat_service import (
    download_partner_attachment,
    get_ai_response,
    get_messages,
    get_total_unread_for_partner,
    list_rooms,
    mark_messages_read,
    search_messages,
    send_message,
    upload_chat_file,
)
from app.services.client_service import _get_partner_id_for_user
from app.services.s3_service import delete_file_async

router = APIRouter(prefix="/chat", tags=["chat"])


def _message_payload(msg: ChatMessageRead) -> dict:
    return {
        "id": msg.id,
        "room_id": msg.room_id,
        "sender_id": msg.sender_id,
        "sender_type": msg.sender_type,
        "sender_name": msg.sender_name,
        "sender_avatar_url": msg.sender_avatar_url,
        "text": msg.text,
        "delivery_status": msg.delivery_status,
        "bitrix_sync_status": msg.bitrix_sync_status,
        "bitrix_sync_error_code": msg.bitrix_sync_error_code,
        "bitrix_message_id": msg.bitrix_message_id,
        "attachment_url": msg.attachment_url,
        "attachment_filename": msg.attachment_filename,
        "attachment_size": msg.attachment_size,
        "attachment_mime_type": msg.attachment_mime_type,
        "created_at": str(msg.created_at),
        "reactions": [reaction.model_dump() for reaction in msg.reactions],
        "reply": msg.reply.model_dump() if msg.reply else None,
    }


@router.get("/rooms", response_model=list[ChatRoomRead])
async def chat_rooms(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    rooms = await list_rooms(db, partner_id)
    await db.commit()
    return rooms


@router.get("/unread-count")
async def partner_unread_count(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    count = await get_total_unread_for_partner(db, partner_id)
    return {"unread_count": count}


@router.get("/rooms/{room_id}/messages", response_model=list[ChatMessageRead])
async def room_messages(
    room_id: str,
    limit: int = Query(50, le=100),  # noqa: B008
    before: str | None = Query(None),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    msgs = await get_messages(
        db,
        room_id,
        partner_id,
        limit=limit,
        before=before,
        viewer_id=str(current_user.id),
    )
    count = await mark_messages_read(db, room_id, reader_role="partner")
    if count:
        await broadcast_messages_read(room_id, exclude_user_id=str(current_user.id))
    await db.commit()
    return msgs


@router.get("/rooms/{room_id}/search", response_model=ChatMessageSearchRead)
async def room_message_search(
    room_id: str,
    q: str = Query(..., min_length=2, max_length=100),  # noqa: B008
    limit: int = Query(30, ge=1, le=100),  # noqa: B008
    offset: int = Query(0, ge=0),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    # Поиск только читает переписку: отметку «прочитано» и рассылку не трогаем.
    items, total = await search_messages(
        db,
        room_id,
        query=q,
        limit=limit,
        offset=offset,
        partner_id=partner_id,
    )
    return ChatMessageSearchRead(query=q, total=total, items=items)


@router.post("/rooms/{room_id}/messages", response_model=ChatMessageRead, status_code=201)
async def post_message(
    room_id: str,
    body: ChatMessageCreate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    msg = await send_message(
        db,
        room_id,
        str(current_user.id),
        "user",
        body.text,
        partner_id=partner_id,
        reply=body.reply,
        viewer=current_user,
    )

    from app.models.chat import ChatRoom

    room = await db.get(ChatRoom, room_id)
    ai_msg = None
    if room and room.type == "ai_assistant":
        ai_text = await get_ai_response(body.text)
        ai_msg = await send_message(
            db,
            room_id,
            str(current_user.id),
            "bot",
            ai_text,
            viewer=current_user,
        )

    await db.commit()

    await broadcast_new_message(_message_payload(msg), exclude_user_id=str(current_user.id), room_id=room_id)
    if ai_msg:
        await broadcast_new_message(_message_payload(ai_msg), room_id=room_id)

    return msg


@router.post("/rooms/{room_id}/attachments", response_model=ChatMessageRead, status_code=201)
async def post_attachment(
    room_id: str,
    text: str = Form(""),  # noqa: B008
    file: UploadFile = File(...),  # noqa: B008
    reply_message_id: str | None = Form(None),  # noqa: B008
    reply_snippet: str = Form(""),  # noqa: B008
    reply_selection_start: int | None = Form(None),  # noqa: B008
    reply_selection_end: int | None = Form(None),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    reply = (
        ChatMessageReplyCreate(
            message_id=reply_message_id,
            snippet=reply_snippet,
            selection_start=reply_selection_start,
            selection_end=reply_selection_end,
        )
        if reply_message_id
        else None
    )
    s3_key, filename, size, mime_type = await upload_chat_file(file)
    try:
        msg = await send_message(
            db,
            room_id,
            str(current_user.id),
            "user",
            html.escape(text.strip(), quote=True) if text else "",
            partner_id=partner_id,
            attachment_s3_key=s3_key,
            attachment_filename=filename,
            attachment_size=size,
            attachment_mime_type=mime_type,
            reply=reply,
            viewer=current_user,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        await delete_file_async(s3_key)
        raise

    await broadcast_new_message(_message_payload(msg), exclude_user_id=str(current_user.id), room_id=room_id)
    return msg


@router.get("/messages/{message_id}/attachment")
async def download_message_attachment(
    message_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    """Скачать файл из сообщения чата.

    Файл отдаём через API, а не ссылкой на хранилище: ссылка на хранилище
    живёт 15 минут и открывается у любого, кому её передали. Здесь права
    проверяются на каждый запрос, а имя файла приходит исходным.
    """
    partner_id = await _get_partner_id_for_user(db, str(current_user.id))
    data, filename, mime_type = await download_partner_attachment(
        db,
        message_id,
        partner_id=partner_id,
    )
    return Response(
        content=data,
        media_type=mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
            "Cache-Control": "no-store",
        },
    )


@router.post("/messages/{message_id}/reactions", response_model=ChatMessageReactionsRead)
async def toggle_message_reaction(
    message_id: str,
    body: ChatReactionToggle,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    """Поставить или снять реакцию на сообщение.

    Права проверяет сервис: партнёр — только в своей комнате, админ и
    супер-админ — только в служебных комнатах. Текст сообщения не
    меняется, в Bitrix реакция не уходит.
    """
    room, normalized_message_id, reactions = await toggle_reaction(db, message_id, current_user, body.emoji)
    await db.commit()

    await broadcast_reactions_updated(
        str(room.id),
        normalized_message_id,
        [reaction.model_dump() for reaction in reactions],
        exclude_user_id=str(current_user.id),
    )
    return ChatMessageReactionsRead(message_id=normalized_message_id, reactions=reactions)
