from calendar import monthrange
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.time import moscow_today
from app.models.court_fee import CourtFee
from app.models.partner import Partner


def add_calendar_month(value: date) -> date:
    """Return the same calendar day next month, clamped to month end."""
    year = value.year + (1 if value.month == 12 else 0)
    month = 1 if value.month == 12 else value.month + 1
    day = min(value.day, monthrange(year, month)[1])
    return date(year, month, day)


async def get_base_promotion_period(
    session: AsyncSession,
    partner: Partner,
) -> tuple[date | None, date | None]:
    """Return the promotion period calculated from the first client's fee.

    The first client is the first court fee ever created for the partner,
    including a fee whose client was deleted later: the period must not start
    over after the client disappears. The end date is exactly one calendar
    month after the start, without a manually granted extension.
    """
    if partner.free_client_limit <= 0:
        return None, None

    first_created_at = await session.scalar(
        select(func.min(CourtFee.created_at)).where(CourtFee.partner_id == partner.id)
    )
    if first_created_at is None:
        return None, None

    start = moscow_today(first_created_at)
    return start, add_calendar_month(start)


async def get_promotion_period(
    session: AsyncSession,
    partner: Partner,
) -> tuple[date | None, date | None]:
    """Return the effective promotion period, including an admin extension."""
    start, end = await get_base_promotion_period(session, partner)
    if start is None or end is None:
        return start, end

    extended_until = partner.promotion_extended_until
    if extended_until is not None and extended_until > end:
        end = extended_until
    return start, end


async def sync_promotion_period(
    session: AsyncSession,
    partner: Partner,
) -> tuple[date | None, date | None]:
    """Store the promotion dates derived from the first client."""
    start, end = await get_promotion_period(session, partner)
    partner.promotion_start_date = start
    partner.promotion_end_date = end
    return start, end
