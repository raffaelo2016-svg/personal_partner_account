from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, NotFound
from app.models.client import Client
from app.models.client_verification import ClientVerification
from app.models.user import User
from app.schemas.client import ClientRead
from app.services.audit import audit_log
from app.services.client_service import get_client

MAX_COMMENT_LENGTH = 1000


async def set_client_verification(
    session: AsyncSession,
    client_id: str,
    *,
    checked: bool,
    comment: str | None,
    user: User,
) -> ClientRead:
    """Поставить или снять ручную отметку проверки.

    Запись живёт отдельно от ``clients`` и не меняет ``clients.updated_at``.
    """
    client = await session.get(Client, client_id)
    if client is None or client.deleted_at is not None:
        raise NotFound("Client not found")

    cleaned = (comment or "").strip() or None
    if cleaned is not None and len(cleaned) > MAX_COMMENT_LENGTH:
        raise BadRequest(f"Комментарий не длиннее {MAX_COMMENT_LENGTH} символов")

    existing = await session.get(ClientVerification, client.id)
    changed = False
    if checked:
        if existing is None:
            session.add(
                ClientVerification(
                    client_id=client.id,
                    checked_at=datetime.now(UTC),
                    checked_by=user.id,
                    comment=cleaned,
                )
            )
            changed = True
        else:
            # Повторная отметка уже проверенного клиента — это правка
            # комментария, а не новая проверка: дату и автора не сдвигаем.
            if existing.comment != cleaned:
                existing.comment = cleaned
                changed = True
        action = "client_verified"
    else:
        if existing is not None:
            await session.delete(existing)
            changed = True
        action = "client_verification_removed"

    if changed:
        audit_log(
            action=action,
            user_id=str(user.id),
            actor_label=user.email,
            target_id=str(client.id),
            target_type="client",
            target_label=client.full_name,
            details={"checked": checked, "has_comment": bool(cleaned)},
        )

    await session.flush()
    return await get_client(session, client_id, with_verification=True)
