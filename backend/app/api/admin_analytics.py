from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_role
from app.core.time import moscow_now
from app.database import get_db
from app.models.client import Client
from app.models.partner import Partner
from app.services.client_service import (
    BEFORE_COURT_STATUSES,
    COMPLETED_STATUSES,
    IN_COURT_STATUSES,
)

router = APIRouter(prefix="/admin/analytics", tags=["admin-analytics"])

# Единый порядок статусов на панели «Дела»: от подачи документов к завершению.
STATUS_ORDER = [
    "documents_collection",
    "documents_formation",
    "sent_to_court",
    "documents_decision",
    "waiting_hearing",
    "restructuring",
    "auction",
    "realization",
    "completed",
]

NO_MOVEMENT_DAYS = 14
NEW_CLIENTS_DAYS = 30


@router.get("/cases")
async def cases_analytics(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user=Depends(require_role("admin")),  # noqa: B008
):
    """Сводка по портфелю: статусы, группы, партнёры, отсутствие движения.

    Read-only агрегаты поверх clients. Используется панелью «Дела».
    """
    active = Client.deleted_at.is_(None)

    status_rows = (
        await db.execute(
            select(Client.status, func.count().label("count"))
            .where(active)
            .group_by(Client.status)
        )
    ).all()
    status_counts = {row.status: int(row.count) for row in status_rows}
    total = sum(status_counts.values())

    by_status = [
        {"status": status, "count": status_counts.get(status, 0)}
        for status in STATUS_ORDER
    ]
    # Статусы, которых нет в справочнике, не теряем — показываем в конце.
    known = set(STATUS_ORDER)
    for status, count in status_counts.items():
        if status not in known:
            by_status.append({"status": status, "count": count})

    by_group = {
        "before_court": sum(status_counts.get(s, 0) for s in BEFORE_COURT_STATUSES),
        "in_court": sum(status_counts.get(s, 0) for s in IN_COURT_STATUSES),
        "completed": sum(status_counts.get(s, 0) for s in COMPLETED_STATUSES),
    }

    partner_rows = (
        await db.execute(
            select(
                Partner.id,
                Partner.company_name,
                func.count(Client.id).label("count"),
            )
            .join(Client, Client.partner_id == Partner.id)
            .where(active, Partner.deleted_at.is_(None))
            .group_by(Partner.id, Partner.company_name)
            .order_by(func.count(Client.id).desc())
            .limit(10)
        )
    ).all()

    now = datetime.now(UTC)
    stale_cutoff = now - timedelta(days=NO_MOVEMENT_DAYS)
    new_cutoff = now - timedelta(days=NEW_CLIENTS_DAYS)

    without_movement = (
        await db.execute(
            select(func.count()).where(
                active,
                Client.status.notin_(COMPLETED_STATUSES),
                Client.updated_at < stale_cutoff,
            )
        )
    ).scalar() or 0

    new_clients = (
        await db.execute(select(func.count()).where(active, Client.created_at >= new_cutoff))
    ).scalar() or 0

    in_court_now = status_counts.get("realization", 0) + status_counts.get("auction", 0)

    return {
        "total": total,
        "by_status": by_status,
        "by_group": by_group,
        "by_partner": [
            {
                "partner_id": str(row.id),
                "company_name": row.company_name,
                "count": int(row.count),
            }
            for row in partner_rows
        ],
        "without_movement": int(without_movement),
        "new_last_30_days": int(new_clients),
        "in_realization": status_counts.get("realization", 0),
        "in_court_now": in_court_now,
        "no_movement_days": NO_MOVEMENT_DAYS,
        "generated_at": moscow_now().isoformat(),
    }
