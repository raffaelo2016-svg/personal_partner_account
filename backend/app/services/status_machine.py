import structlog
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.exceptions import BadRequest, NotFound
from app.models.client import Client
from app.models.client_status_log import ClientStatusLog
from app.services.audit import audit_log
from app.services.status_catalog import (
    STAGE_ORDER,
    STATUS_TRANSITIONS,
    comment_requirement_text,
    is_comment_required,
    normalize_status,
    stage_of,
)

logger = structlog.get_logger()

# Таблица переходов и порядок статусов живут в едином справочнике
# app/services/status_catalog.py; здесь только операции над ними.
__all__ = ["STAGE_ORDER", "STATUS_TRANSITIONS", "change_status", "get_status_history"]


async def change_status(
    session: AsyncSession,
    client_id: str,
    new_status_str: str,
    user_id: str,
    *,
    comment: str | None = None,
    partner_id: str | None = None,
) -> Client:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    current = normalize_status(client.status)
    if current is None:
        logger.warning(
            "status_change_rejected",
            client_id=str(client.id),
            reason="unknown_current_status",
            current=client.status,
        )
        raise BadRequest(f"Unknown current status: {client.status}")

    # Старые коды из env, Битрикса и старых записей приводим к новым,
    # чтобы переходы продолжали работать.
    target = normalize_status(new_status_str)
    if target is None:
        logger.warning(
            "status_change_rejected",
            client_id=str(client.id),
            reason="invalid_status",
            requested=new_status_str,
        )
        raise BadRequest(f"Invalid status: {new_status_str}")

    # Последовательность статусов больше не обязательна (решение 03.12.2026):
    # в деле бывают параллельные процессы и откаты, админ ставит тот статус,
    # который соответствует реальности. Таблица STATUS_TRANSITIONS остаётся
    # справочной — её отдаёт /admin/client-statuses и показывает настройки.
    if target not in STATUS_TRANSITIONS.get(current, []):
        logger.info(
            "status_change_outside_sequence",
            client_id=str(client.id),
            from_status=current.value,
            to_status=target.value,
        )

    # Для части статусов комментарий обязателен: причина прекращения или
    # требования суда. Пишется в ClientStatusLog.comment.
    if is_comment_required(target) and not (comment or "").strip():
        logger.warning(
            "status_change_rejected",
            client_id=str(client.id),
            reason="comment_required",
            to_status=target.value,
        )
        raise BadRequest(comment_requirement_text(target) or "Комментарий обязателен")

    old_status = client.status
    client.status = target.value
    await session.flush()

    log_entry = ClientStatusLog(
        client_id=client.id,
        from_status=old_status,
        to_status=target.value,
        changed_by=user_id,
        comment=comment,
    )
    session.add(log_entry)
    await session.flush()

    # Завершающие статусы закрывают открытые задачи клиента, чтобы они не висели
    # в задачнике после того, как работа по делу остановлена.
    if stage_of(target) == "completed" and stage_of(current) != "completed":
        await _close_client_tasks(session, client, user_id=user_id)

    # Введение клиента в процедуру даёт агенту начисление (одно дело — одно начисление).
    # Сравниваем через нормализацию: старое значение из env (restructuring)
    # должно указывать на новый статус плана.
    if target == normalize_status(settings.AGENT_ACCRUAL_STATUS):
        from app.services.agent_service import accrue_for_client

        await accrue_for_client(session, client)

    audit_log(
        action="change_client_status",
        user_id=user_id,
        target_id=str(client.id),
        target_type="client",
        details={"from": old_status, "to": target.value},
    )
    logger.info("client_status_changed", client_id=str(client.id), from_status=old_status, to_status=target.value)
    return client


async def _close_client_tasks(session: AsyncSession, client: Client, *, user_id: str) -> None:
    """Закрыть открытые задачи клиента при переводе в завершающий статус."""
    from app.models.task import Task
    from app.schemas.task import TaskUpdate
    from app.services.task_service import update_task

    task_ids = list(
        (
            await session.scalars(
                select(Task.id).where(
                    Task.client_id == client.id,
                    Task.status.in_(("pending", "in_progress", "overdue")),
                )
            )
        ).all()
    )
    for task_id in task_ids:
        try:
            await update_task(
                session,
                str(task_id),
                TaskUpdate(status="completed"),
                user_id=user_id,
            )
        except Exception as exc:  # noqa: BLE001 - задача не должна ломать смену статуса
            logger.warning(
                "client_task_autoclose_failed",
                client_id=str(client.id),
                task_id=str(task_id),
                error_type=type(exc).__name__,
            )


async def get_status_history(
    session: AsyncSession,
    client_id: str,
    *,
    partner_id: str | None = None,
) -> list[ClientStatusLog]:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    result = await session.execute(
        select(ClientStatusLog)
        .where(ClientStatusLog.client_id == client_id)
        .order_by(ClientStatusLog.changed_at.desc())
    )
    return list(result.scalars().all())
