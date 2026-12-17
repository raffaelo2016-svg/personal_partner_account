"""Start the court fee promotion month on the partner's first client date.

Revision ID: f2b8d4c6e901
Revises: b2f14a89d203
"""

from calendar import monthrange
from collections.abc import Sequence
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import sqlalchemy as sa

from alembic import op

revision: str = "f2b8d4c6e901"
down_revision: str | None = "b2f14a89d203"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _add_calendar_month(value: date) -> date:
    year = value.year + (1 if value.month == 12 else 0)
    month = 1 if value.month == 12 else value.month + 1
    day = min(value.day, monthrange(year, month)[1])
    return date(year, month, day)


def _moscow_date(value: datetime | str) -> date:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(ZoneInfo("Europe/Moscow")).date()


def upgrade() -> None:
    """Replace admin-selected dates with the first client's actual date.

    Existing free fees are kept as they are: the migration only corrects the
    period boundaries used for future accruals.
    """
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            """
            SELECT p.id, MIN(cf.created_at) AS first_created_at
            FROM partners p
            LEFT JOIN court_fees cf ON cf.partner_id = p.id
            WHERE p.free_client_limit > 0
            GROUP BY p.id
            """
        )
    ).mappings()

    for row in rows:
        first_created_at = row["first_created_at"]
        if first_created_at is None or row["id"] is None:
            start = None
            end = None
        else:
            start = _moscow_date(first_created_at)
            end = _add_calendar_month(start)
        bind.execute(
            sa.text(
                """
                UPDATE partners
                SET promotion_start_date = :start, promotion_end_date = :end
                WHERE id = :partner_id
                """
            ),
            {"start": start, "end": end, "partner_id": row["id"]},
        )


def downgrade() -> None:
    # The previous admin-selected dates cannot be reconstructed.
    pass
