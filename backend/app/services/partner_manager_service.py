"""Персональный администратор партнёра: назначение, перезакрепление, снятие.

Один партнёр — ровно один администратор. Менять может только super_admin;
каждое изменение пишется в ``audit_logs`` с указанием актора, партнёра,
администратора и прежнего администратора.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFound
from app.models.client import Client
from app.models.partner import Partner
from app.models.user import User
from app.schemas.partner_manager import AdminPartnersRead, ManagedPartnerRead, ManagerAdminRead
from app.services.audit import audit_log
from app.services.avatar_service import build_avatar_url
from app.services.notification_service import create_notification

logger = structlog.get_logger()

MANAGER_ROLES = ("admin", "super_admin")
ASSIGNED_ACTION = "partner_manager_assigned"
UNASSIGNED_ACTION = "partner_manager_unassigned"
ASSIGNED_NOTIFICATION_TYPE = "partner_assigned"


def _clean(value: str | None) -> str | None:
    return " ".join((value or "").split()).strip() or None


def _person_name(user: User | None) -> str | None:
    if user is None:
        return None
    return _clean(user.full_name) or _clean(user.email)


def _actor_label(actor: User) -> str:
    return _person_name(actor) or str(actor.id)


def _parse_uuid(value: str | uuid.UUID, message: str = "Not found") -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError) as exc:
        raise NotFound(message) from exc


async def get_manager_or_404(session: AsyncSession, admin_id: str | uuid.UUID) -> User:
    """Администратор, которому назначаем партнёров."""
    parsed = _parse_uuid(admin_id, "Admin not found")
    admin = await session.get(User, parsed)
    if admin is None or admin.role not in MANAGER_ROLES:
        raise NotFound("Admin not found")
    return admin


async def _clients_count(session: AsyncSession, partner_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not partner_ids:
        return {}
    rows = (
        await session.execute(
            select(Client.partner_id, func.count(Client.id))
            .where(Client.partner_id.in_(partner_ids), Client.deleted_at.is_(None))
            .group_by(Client.partner_id)
        )
    ).all()
    return {partner_id: int(count) for partner_id, count in rows}


async def _managed_partners(session: AsyncSession, admin_id: uuid.UUID) -> list[ManagedPartnerRead]:
    partners = list(
        (
            await session.execute(
                select(Partner)
                .where(Partner.manager_user_id == admin_id, Partner.deleted_at.is_(None))
                .order_by(Partner.company_name)
            )
        )
        .scalars()
        .all()
    )
    counts = await _clients_count(session, [p.id for p in partners])
    return [
        ManagedPartnerRead(
            id=str(p.id),
            company_name=p.company_name,
            region=p.region,
            status=p.status,
            clients_count=counts.get(p.id, 0),
        )
        for p in partners
    ]


def _admin_read(admin: User) -> ManagerAdminRead:
    return ManagerAdminRead(
        id=str(admin.id),
        full_name=_person_name(admin),
        email=admin.email,
        position=admin.position,
        avatar_url=build_avatar_url(admin.avatar_key),
    )


def _assigned_message(partner_names: list[str]) -> str:
    names = [f"«{name}»" for name in partner_names]
    if len(names) == 1:
        return f"Партнёр {names[0]} закреплён за вами."
    if len(names) <= 3:
        return f"Закреплены партнёры: {', '.join(names)}."
    return f"Закреплено партнёров: {len(names)}."


async def get_admin_partners(session: AsyncSession, admin_id: str | uuid.UUID) -> AdminPartnersRead:
    admin = await get_manager_or_404(session, admin_id)
    return AdminPartnersRead(
        admin=_admin_read(admin),
        partners=await _managed_partners(session, admin.id),
    )


async def _manager_names(session: AsyncSession, user_ids: set[uuid.UUID]) -> dict[uuid.UUID, str | None]:
    if not user_ids:
        return {}
    rows = (await session.execute(select(User.id, User.full_name, User.email).where(User.id.in_(user_ids)))).all()
    return {row.id: _clean(row.full_name) or _clean(row.email) for row in rows}


async def assign_partners(
    session: AsyncSession,
    admin_id: str | uuid.UUID,
    partner_ids: list[uuid.UUID],
    actor: User,
) -> AdminPartnersRead:
    """Закрепить перечисленных партнёров за администратором.

    Партнёр, закреплённый за другим администратором, переходит к этому —
    с записью в аудите. Остальные партнёры не затрагиваются.
    """
    admin = await get_manager_or_404(session, admin_id)

    wanted = list(dict.fromkeys(partner_ids))
    partners: dict[uuid.UUID, Partner] = {}
    if wanted:
        rows = (
            (await session.execute(select(Partner).where(Partner.id.in_(wanted), Partner.deleted_at.is_(None))))
            .scalars()
            .all()
        )
        partners = {p.id: p for p in rows}
        missing = [str(pid) for pid in wanted if pid not in partners]
        if missing:
            raise NotFound(f"Partner not found: {', '.join(missing)}")

    previous_ids = {
        p.manager_user_id for p in partners.values() if p.manager_user_id is not None and p.manager_user_id != admin.id
    }
    previous_names = await _manager_names(session, previous_ids)

    now = datetime.now(UTC)
    changed = 0
    assigned_names: list[str] = []
    for partner_id in wanted:
        partner = partners[partner_id]
        if partner.manager_user_id == admin.id:
            continue

        previous_id = partner.manager_user_id
        partner.manager_user_id = admin.id
        partner.manager_assigned_at = now
        partner.manager_assigned_by = actor.id
        changed += 1
        assigned_names.append(partner.company_name)

        audit_log(
            action=ASSIGNED_ACTION,
            user_id=str(actor.id),
            actor_label=_actor_label(actor),
            target_id=str(partner.id),
            target_type="partner",
            target_label=partner.company_name,
            details={
                "partner_id": str(partner.id),
                "partner_name": partner.company_name,
                "admin_id": str(admin.id),
                "admin_name": _person_name(admin),
                "previous_manager_id": str(previous_id) if previous_id else None,
                "previous_manager_name": previous_names.get(previous_id) if previous_id else None,
            },
        )

    await session.flush()
    if changed:
        logger.info(
            "partner_manager_assigned",
            admin_id=str(admin.id),
            actor_id=str(actor.id),
            changed=changed,
        )
        # Колокольчик только новому админу: прежнему не шлём. Себе — тоже,
        # чтобы не показывать уведомление о собственном действии.
        if admin.id != actor.id:
            await create_notification(
                session,
                user_id=str(admin.id),
                notif_type=ASSIGNED_NOTIFICATION_TYPE,
                title="Вам закреплены партнёры",
                message=_assigned_message(assigned_names),
                link="/admin/partners",
            )

    return AdminPartnersRead(
        admin=_admin_read(admin),
        partners=await _managed_partners(session, admin.id),
    )


async def detach_partner(
    session: AsyncSession,
    admin_id: str | uuid.UUID,
    partner_id: str | uuid.UUID,
    actor: User,
) -> None:
    """Снять партнёра с этого администратора. Повторное снятие — no-op."""
    admin = await get_manager_or_404(session, admin_id)
    parsed_partner_id = _parse_uuid(partner_id, "Partner not found")

    partner = await session.get(Partner, parsed_partner_id)
    if partner is None or partner.deleted_at is not None:
        raise NotFound("Partner not found")
    if partner.manager_user_id != admin.id:
        return

    partner.manager_user_id = None
    partner.manager_assigned_at = None
    partner.manager_assigned_by = None
    await session.flush()

    audit_log(
        action=UNASSIGNED_ACTION,
        user_id=str(actor.id),
        actor_label=_actor_label(actor),
        target_id=str(partner.id),
        target_type="partner",
        target_label=partner.company_name,
        details={
            "partner_id": str(partner.id),
            "partner_name": partner.company_name,
            "admin_id": str(admin.id),
            "admin_name": _person_name(admin),
            "previous_manager_id": str(admin.id),
            "previous_manager_name": _person_name(admin),
        },
    )
    logger.info(
        "partner_manager_unassigned",
        admin_id=str(admin.id),
        partner_id=str(partner.id),
        actor_id=str(actor.id),
    )
