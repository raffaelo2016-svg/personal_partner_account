from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFound
from app.models.client import Client
from app.models.client_status_log import ClientStatusLog
from app.models.enums import ClientStatus
from app.services.status_catalog import (
    STAGE_LABELS,
    STAGE_ORDER,
    STATUS_ORDER,
    normalize_status,
    statuses_of_stage,
)

StageDict = dict[str, Any]

# Пять этапов дела для прогресс-бара. ``stage_key`` — этап, ``status_key`` —
# первый статус этапа: по нему считается позиция в LINEAR_STATUS_ORDER.
STAGES: list[StageDict] = [
    {"id": index, "title": STAGE_LABELS[stage], "stage_key": stage, "status_key": statuses_of_stage(stage)[0]}
    for index, stage in enumerate(STAGE_ORDER, start=1)
]

LINEAR_STATUS_ORDER: list[ClientStatus] = list(STATUS_ORDER)


def _get_status_index(status_str: str) -> int:
    """Индекс статуса в линейном порядке; -1, если статус неизвестен."""
    status = normalize_status(status_str)
    if status is not None and status in LINEAR_STATUS_ORDER:
        return LINEAR_STATUS_ORDER.index(status)
    return -1


def _get_stage_index(status_str: str) -> int:
    """Индекс этапа, в котором находится статус; -1, если статус неизвестен."""
    status_index = _get_status_index(status_str)
    if status_index < 0:
        return -1
    stage_index = -1
    for index, stage in enumerate(STAGES):
        if _get_status_index(stage["status_key"].value) <= status_index:
            stage_index = index
    return stage_index


async def get_progress(
    session: AsyncSession,
    client_id: str,
    *,
    partner_id: str | None = None,
) -> dict:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    current_stage_index = _get_stage_index(client.status)

    logs_result = await session.execute(
        select(ClientStatusLog.to_status, ClientStatusLog.changed_at)
        .where(ClientStatusLog.client_id == client_id)
        .order_by(ClientStatusLog.changed_at)
    )
    completed_statuses: dict[str, str] = {}
    for row in logs_result:
        completed_statuses[row.to_status] = str(row.changed_at) if row.changed_at else ""

    total_stages = len(STAGES)
    completed_count = 0
    stages_output = []

    last_stage_index = total_stages - 1
    for stage_index, stage in enumerate(STAGES):
        if stage_index < current_stage_index:
            stage_status = "completed"
            completed_count += 1
        elif stage_index == current_stage_index:
            # «Завершено» — терминальный этап: попав в него, этап пройден,
            # иначе закрытое дело никогда не покажет 100%.
            if stage_index == last_stage_index:
                stage_status = "completed"
                completed_count += 1
            else:
                stage_status = "in_progress"
        else:
            stage_status = "pending"

        stages_output.append(
            {
                "id": stage["id"],
                "title": stage["title"],
                "status": stage_status,
                "completed_at": completed_statuses.get(stage["status_key"].value),
            }
        )

    overall_percent = round((completed_count / total_stages) * 100) if total_stages > 0 else 0

    return {
        "overall_percent": overall_percent,
        "current_status": client.status,
        "stages": stages_output,
    }
