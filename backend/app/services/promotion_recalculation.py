"""Apply promotion terms calculated from the first client to eligible outstanding fees."""

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.time import moscow_date_bounds_utc, moscow_today
from app.models.audit_log import AuditLog
from app.models.client import Client
from app.models.court_fee import CourtFee
from app.models.partner import Partner
from app.models.transaction import Transaction
from app.services.promotion_service import get_promotion_period


async def apply_promotion_to_open_fees(session: AsyncSession, partner: Partner) -> int:
    """Grant remaining free slots in creation order; preserve paid/existing free fees."""
    if partner.free_client_limit <= 0:
        return 0

    start, end = await get_promotion_period(session, partner)
    if start is None or end is None:
        return 0

    today = moscow_today()
    if today < start or today > end:
        return 0

    start_at, end_at = moscow_date_bounds_utc(start, end)
    conditions = [CourtFee.created_at >= start_at, CourtFee.created_at < end_at]

    fees = (
        (
            await session.execute(
                select(CourtFee)
                .where(CourtFee.partner_id == partner.id, CourtFee.deleted_at.is_(None), *conditions)
                .order_by(CourtFee.created_at, CourtFee.id)
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    # Count every promo-free client, including free fees outside the current
    # period: an earlier discount must also consume the fixed limit.
    used_count = await session.scalar(
        select(func.count(CourtFee.id)).where(
            CourtFee.partner_id == partner.id,
            CourtFee.deleted_at.is_(None),
            CourtFee.status == "promo_free",
        )
    )
    remaining = max(0, partner.free_client_limit - (used_count or 0))
    changed = 0
    for fee in fees:
        if remaining == 0:
            break
        if fee.status not in ("unpaid", "overdue") or fee.paid_at is not None:
            continue
        client = await session.get(Client, fee.client_id)
        if client is None or client.deleted_at is not None:
            continue
        payment_in_progress = await session.scalar(
            select(
                exists().where(
                    Transaction.court_fee_id == fee.id,
                    Transaction.status.in_(["pending", "completed"]),
                )
            )
        )
        if payment_in_progress:
            continue
        previous_amount = fee.amount
        fee.discount_amount = fee.base_amount
        fee.amount = 0
        fee.status = "promo_free"
        session.add(
            AuditLog(
                action="apply_promotion_to_existing_fee",
                target_id=str(fee.id),
                target_type="court_fee",
                details={
                    "partner_id": str(partner.id),
                    "client_id": str(fee.client_id),
                    "previous_amount": previous_amount,
                    "amount": 0,
                },
            )
        )
        remaining -= 1
        changed += 1
    await session.flush()
    return changed
