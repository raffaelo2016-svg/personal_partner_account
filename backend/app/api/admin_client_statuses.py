"""Справочник бизнес-статусов клиента для админской части.

Отдаёт этапы, статусы с подписями, пояснениями и пометками, а также таблицу
переходов. Источник данных — ``app/services/status_catalog.py``, поэтому
интерфейс не может разъехаться с правилами статус-машины.
"""

from fastapi import APIRouter, Depends

from app.core.dependencies import require_role
from app.services.status_catalog import (
    STAGE_LABELS,
    STAGE_ORDER,
    STATUS_DESCRIPTIONS,
    STATUS_FLAG,
    STATUS_LABELS,
    STATUS_ORDER,
    STATUS_STAGE,
    STATUS_TRANSITIONS,
    is_comment_required,
)

router = APIRouter(prefix="/admin/client-statuses", tags=["admin-client-statuses"])


@router.get("")
async def list_client_statuses(
    _current_user=Depends(require_role("admin")),  # noqa: B008
):
    """Справочник: 5 этапов, 17 статусов и разрешённые переходы."""
    return {
        "stages": [{"value": stage.value, "label": STAGE_LABELS[stage]} for stage in STAGE_ORDER],
        "statuses": [
            {
                "value": status.value,
                "label": STATUS_LABELS[status],
                "stage": STATUS_STAGE[status].value,
                "description": STATUS_DESCRIPTIONS[status],
                "flag": STATUS_FLAG[status],
                "comment_required": is_comment_required(status),
            }
            for status in STATUS_ORDER
        ],
        "transitions": {
            status.value: [target.value for target in STATUS_TRANSITIONS.get(status, [])] for status in STATUS_ORDER
        },
    }
