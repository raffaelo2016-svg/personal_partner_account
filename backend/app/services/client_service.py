import uuid

import structlog
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, NotFound
from app.models.arbitration_manager import ArbitrationManager
from app.models.client import Client
from app.models.client_verification import ClientVerification
from app.models.enums import ClientStage
from app.models.notification import Notification
from app.models.partner import Partner
from app.models.user import User
from app.schemas.client import (
    ClientCardUpdate,
    ClientCreate,
    ClientRead,
    ClientStats,
    ClientUpdate,
    ClientVerificationRead,
)
from app.services.audit import audit_log
from app.services.status_catalog import statuses_of_stage

logger = structlog.get_logger()


def _client_to_read(
    c: Client,
    *,
    partner_name: str | None = None,
    court_fee_per_client: int | None = None,
    verification: ClientVerificationRead | None = None,
    arbitration_manager_name: str | None = None,
) -> ClientRead:
    return ClientRead(
        id=str(c.id),
        partner_id=str(c.partner_id),
        partner_name=partner_name,
        type=c.type,
        document_preparation_mode=c.document_preparation_mode,
        document_generation_data=c.document_generation_data or {},
        status=c.status,
        full_name=c.full_name,
        date_of_birth=c.date_of_birth,
        passport_series=c.passport_series,
        passport_number=c.passport_number,
        passport_issue_date=c.passport_issue_date,
        passport_issued_by=c.passport_issued_by,
        registration_address=c.registration_address,
        inn=c.inn,
        snils=c.snils,
        phone=c.phone,
        email=c.email,
        region=c.region,
        arbitrage_court=c.arbitrage_court,
        case_number=c.case_number,
        court_procedure_date=c.court_procedure_date,
        arbitration_manager_id=str(c.arbitration_manager_id) if c.arbitration_manager_id else None,
        arbitration_manager_name=arbitration_manager_name,
        court_fee_per_client=court_fee_per_client,
        bitrix_sync_status=c.bitrix_sync_status,
        bitrix_sync_error_code=c.bitrix_sync_error_code,
        bitrix_contact_id=c.bitrix_contact_id,
        bitrix_deal_id=c.bitrix_deal_id,
        bitrix_sync_requested_at=c.bitrix_sync_requested_at,
        bitrix_synced_at=c.bitrix_synced_at,
        verification=verification,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


async def _get_partner_id_for_user(session: AsyncSession, user_id: str) -> str:
    result = await session.execute(select(Partner).where(Partner.user_id == user_id))
    partner = result.scalar_one_or_none()
    if not partner:
        raise NotFound("Partner profile not found")
    return str(partner.id)


# Категории клиентов выводятся из этапов каталога статусов, чтобы не
# дублировать списки кодов. Имена оставлены прежними: они импортируются
# аналитикой, дашбордом и партнёрским сервисом.
BEFORE_COURT_STATUSES = [status.value for status in statuses_of_stage(ClientStage.BEFORE_COURT)]
# «В суде» в фильтрах и группах — всё, что после подачи и до финала: сам суд,
# реструктуризация и реализация. Иначе половина дел выпадала бы из трёх групп.
IN_COURT_STATUSES = [
    status.value
    for stage in (ClientStage.COURT, ClientStage.RESTRUCTURING, ClientStage.REALIZATION)
    for status in statuses_of_stage(stage)
]
# «Завершено» — отдельный финальный статус: реализация больше не считается
# завершённой стадией (для неё есть этап «Реализация»).
COMPLETED_STATUSES = [status.value for status in statuses_of_stage(ClientStage.COMPLETED)]


def _checked_exists():
    return select(ClientVerification.client_id).where(ClientVerification.client_id == Client.id).exists()


def _apply_client_filters(
    query,
    *,
    partner_id: str | None = None,
    search: str | None = None,
    client_type: str | None = None,
    document_preparation_mode: str | None = None,
    status: str | None = None,
    stage: str | None = None,
    category: str | None = None,
    arbitration_manager_id: str | None = None,
):
    if partner_id:
        query = query.where(Client.partner_id == partner_id)
    if search:
        pattern = f"%{search}%"
        query = query.outerjoin(Partner, Client.partner_id == Partner.id).where(
            Client.full_name.ilike(pattern)
            | Client.phone.ilike(pattern)
            | Client.email.ilike(pattern)
            | Client.case_number.ilike(pattern)
            | Partner.company_name.ilike(pattern)
            | Partner.director_name.ilike(pattern)
        )
    if arbitration_manager_id:
        # «none» — фильтр по клиентам без назначенного управляющего.
        if arbitration_manager_id == "none":
            query = query.where(Client.arbitration_manager_id.is_(None))
        else:
            try:
                manager_uuid = uuid.UUID(arbitration_manager_id)
            except ValueError as exc:
                raise BadRequest("Некорректный арбитражный управляющий в фильтре") from exc
            query = query.where(Client.arbitration_manager_id == manager_uuid)
    if client_type:
        query = query.where(Client.type == client_type)
    if document_preparation_mode:
        # «Кто готовит в суд» относится только к делам до суда. После подачи
        # признак остаётся в карточке, но подготовка уже завершена, поэтому
        # такие клиенты в выборку не попадают.
        query = query.where(
            Client.type == "before_court",
            Client.document_preparation_mode == document_preparation_mode,
        )
    if status:
        query = query.where(Client.status == status)
    if stage:
        # Этап — это набор статусов из справочника; отдельного поля в базе нет.
        stage_statuses = [item.value for item in statuses_of_stage(stage)]
        if not stage_statuses:
            raise BadRequest("Неизвестный этап в фильтре")
        query = query.where(Client.status.in_(stage_statuses))
    if category == "before_court":
        query = query.where(Client.status.in_(BEFORE_COURT_STATUSES))
    elif category == "in_court":
        query = query.where(Client.status.in_(IN_COURT_STATUSES))
    elif category == "completed":
        query = query.where(Client.status.in_(COMPLETED_STATUSES))
    elif category == "active":
        # «В работе»: всё, что ещё не в завершающем статусе.
        query = query.where(Client.status.notin_(COMPLETED_STATUSES))
    return query


async def _build_reads(
    session: AsyncSession,
    rows: list[Client],
    *,
    with_verification: bool = False,
) -> list[ClientRead]:
    if not rows:
        return []

    partner_ids = {c.partner_id for c in rows}
    partner_map: dict[str, Partner] = {}
    if partner_ids:
        p_rows = (await session.execute(select(Partner).where(Partner.id.in_(partner_ids)))).scalars().all()
        partner_map = {str(p.id): p for p in p_rows}

    manager_map: dict[str, str] = {}
    manager_ids = {c.arbitration_manager_id for c in rows if c.arbitration_manager_id}
    if manager_ids:
        m_rows = (
            (await session.execute(select(ArbitrationManager).where(ArbitrationManager.id.in_(manager_ids))))
            .scalars()
            .all()
        )
        manager_map = {str(m.id): m.full_name for m in m_rows}

    verification_map: dict[str, ClientVerificationRead] = {}
    if with_verification:
        v_rows = (
            await session.execute(
                select(
                    ClientVerification,
                    func.coalesce(User.full_name, User.email).label("checked_by_name"),
                )
                .outerjoin(User, User.id == ClientVerification.checked_by)
                .where(ClientVerification.client_id.in_([c.id for c in rows]))
            )
        ).all()
        for verification, checked_by_name in v_rows:
            verification_map[str(verification.client_id)] = ClientVerificationRead(
                checked_at=verification.checked_at,
                checked_by_name=checked_by_name,
                comment=verification.comment,
            )

    return [
        _client_to_read(
            c,
            partner_name=partner_map[str(c.partner_id)].company_name if str(c.partner_id) in partner_map else None,
            court_fee_per_client=partner_map[str(c.partner_id)].court_fee_per_client
            if str(c.partner_id) in partner_map
            else None,
            verification=verification_map.get(str(c.id)),
            arbitration_manager_name=manager_map.get(str(c.arbitration_manager_id))
            if c.arbitration_manager_id
            else None,
        )
        for c in rows
    ]


async def list_clients(
    session: AsyncSession,
    *,
    partner_id: str | None = None,
    search: str | None = None,
    client_type: str | None = None,
    document_preparation_mode: str | None = None,
    status: str | None = None,
    stage: str | None = None,
    category: str | None = None,
    verification: str | None = None,
    arbitration_manager_id: str | None = None,
    with_verification: bool = False,
    offset: int = 0,
    limit: int = 20,
) -> tuple[list[ClientRead], int]:
    base_q = select(Client).where(Client.deleted_at.is_(None))
    base_q = _apply_client_filters(
        base_q,
        partner_id=partner_id,
        search=search,
        client_type=client_type,
        document_preparation_mode=document_preparation_mode,
        status=status,
        stage=stage,
        category=category,
        arbitration_manager_id=arbitration_manager_id,
    )
    if verification == "checked":
        base_q = base_q.where(_checked_exists())
    elif verification == "unchecked":
        base_q = base_q.where(~_checked_exists())

    total = (await session.execute(select(func.count()).select_from(base_q.subquery()))).scalar() or 0
    rows = (
        (await session.execute(base_q.order_by(Client.created_at.desc()).offset(offset).limit(limit))).scalars().all()
    )
    return await _build_reads(session, rows, with_verification=with_verification), total


async def get_verification_summary(
    session: AsyncSession,
    *,
    partner_id: str | None = None,
    search: str | None = None,
    client_type: str | None = None,
    document_preparation_mode: str | None = None,
    status: str | None = None,
    stage: str | None = None,
    category: str | None = None,
) -> tuple[int, int, int]:
    base_q = select(Client).where(Client.deleted_at.is_(None))
    base_q = _apply_client_filters(
        base_q,
        partner_id=partner_id,
        search=search,
        client_type=client_type,
        document_preparation_mode=document_preparation_mode,
        status=status,
        stage=stage,
        category=category,
    )
    total = (await session.execute(select(func.count()).select_from(base_q.subquery()))).scalar() or 0
    checked = (
        await session.execute(select(func.count()).select_from(base_q.where(_checked_exists()).subquery()))
    ).scalar() or 0
    return total, checked, max(total - checked, 0)


async def list_verification_queue(
    session: AsyncSession,
    *,
    search: str | None = None,
    status: str | None = None,
    sort: str = "oldest",
    offset: int = 0,
    limit: int = 50,
) -> tuple[list[ClientRead], int, int, int]:
    base_q = select(Client).where(Client.deleted_at.is_(None))
    if search:
        pattern = f"%{search}%"
        base_q = base_q.where(
            Client.full_name.ilike(pattern) | Client.case_number.ilike(pattern) | Client.phone.ilike(pattern)
        )
    if status:
        base_q = base_q.where(Client.status == status)

    total = (await session.execute(select(func.count()).select_from(base_q.subquery()))).scalar() or 0
    checked = (
        await session.execute(select(func.count()).select_from(base_q.where(_checked_exists()).subquery()))
    ).scalar() or 0

    order = Client.created_at.asc() if sort == "oldest" else Client.created_at.desc()
    rows = (
        (await session.execute(base_q.where(~_checked_exists()).order_by(order).offset(offset).limit(limit)))
        .scalars()
        .all()
    )
    items = await _build_reads(session, rows, with_verification=False)
    return items, total, checked, max(total - checked, 0)


async def get_client(
    session: AsyncSession,
    client_id: str,
    *,
    partner_id: str | None = None,
    with_verification: bool = False,
) -> ClientRead:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    reads = await _build_reads(session, [client], with_verification=with_verification)
    return reads[0]


async def create_client(session: AsyncSession, partner_id: str, data: ClientCreate) -> ClientRead:
    client = Client(
        partner_id=partner_id,
        type=data.type.value,
        document_preparation_mode=data.document_preparation_mode.value,
        document_generation_data=data.document_generation_data,
        status="documents_collection",
        full_name=data.full_name,
        date_of_birth=data.date_of_birth,
        passport_series=data.passport_series,
        passport_number=data.passport_number,
        passport_issue_date=data.passport_issue_date,
        passport_issued_by=data.passport_issued_by,
        registration_address=data.registration_address,
        inn=data.inn,
        snils=data.snils,
        phone=data.phone,
        email=data.email,
        region=data.region,
        arbitrage_court=data.arbitrage_court,
        case_number=data.case_number,
    )
    session.add(client)
    await session.flush()

    partner = await session.get(Partner, client.partner_id)

    from app.services.finance_service import create_court_fee_for_client

    await create_court_fee_for_client(session, client, partner)

    from app.integrations.bitrix24.clients import schedule_client_creation

    await schedule_client_creation(session, client, partner=partner)
    # Scheduling the Bitrix projection updates the client and makes the
    # SQL-expression-backed ``updated_at`` value expire after the flush. Load
    # it explicitly inside the async session so response serialisation does
    # not attempt implicit IO and raise MissingGreenlet.
    await session.refresh(client, ["updated_at"])

    from app.integrations.bitrix24.chat import schedule_chat_message
    from app.models.chat import ChatMessage
    from app.services.chat_service import _msg_to_read, ensure_rooms_for_partner

    rooms = await ensure_rooms_for_partner(session, partner_id)
    room = next(room for room in rooms if room.type == "admin")
    name = partner.director_name.strip() if partner and partner.director_name else ""
    greeting = f"{name}, вы" if name else "Вы"
    message = ChatMessage(
        room_id=room.id,
        sender_id=None,
        sender_type="admin",
        text=(
            f"{greeting} добавили нового клиента — {client.full_name}. Спасибо за доверие!\n\n"
            "Мы оперативно возьмём его в работу и сообщим вам о результатах в этом чате."
        ),
    )
    session.add(message)
    await session.flush()
    await schedule_chat_message(session, message, room=room)
    await session.refresh(message)
    session.info.setdefault("new_client_chat_messages", []).append(_msg_to_read(message))

    admin_ids = (
        await session.scalars(select(User.id).where(User.role.in_(["admin", "super_admin"]), User.is_active.is_(True)))
    ).all()
    session.add_all(
        Notification(
            user_id=admin_id,
            type="new_client",
            title="Новый клиент от партнёра",
            message=f"Партнёр «{partner.company_name}» передал клиента «{client.full_name}».",
            link=f"/admin/clients/{client.id}",
        )
        for admin_id in admin_ids
    )

    audit_log(action="create_client", target_id=str(client.id), target_type="client")
    logger.info("client_created", client_id=str(client.id), partner_id=partner_id)
    return _client_to_read(client, partner_name=partner.company_name if partner else None)


async def retry_client_bitrix_sync(
    session: AsyncSession,
    client_id: str,
    *,
    with_verification: bool = False,
) -> ClientRead:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    partner = await session.get(Partner, client.partner_id)
    if partner is None:
        raise NotFound("Partner profile not found")

    from app.integrations.bitrix24.clients import schedule_client_creation

    await schedule_client_creation(session, client, partner=partner, retry=True)
    await session.flush()
    reads = await _build_reads(session, [client], with_verification=with_verification)
    return reads[0]


async def _apply_status_change(
    session: AsyncSession,
    client_id: str,
    requested_status: object,
    user_id: str | None,
    *,
    comment: str | None = None,
    partner_id: str | None = None,
) -> None:
    """Проводит смену статуса через статус-машину, если статус действительно меняется."""
    from app.core.exceptions import BadRequest
    from app.services.status_catalog import normalize_status
    from app.services.status_machine import change_status

    raw = requested_status.value if hasattr(requested_status, "value") else str(requested_status)
    target = normalize_status(raw)
    if target is None:
        raise BadRequest(f"Неизвестный статус: {raw}")

    client = await session.get(Client, client_id)
    current = normalize_status(client.status) if client is not None else None
    if target == current:
        return
    if not user_id:
        raise BadRequest("Смена статуса без пользователя невозможна")

    await change_status(
        session,
        client_id,
        target.value,
        user_id,
        comment=comment,
        partner_id=partner_id,
    )


async def update_client(
    session: AsyncSession,
    client_id: str,
    data: ClientUpdate | ClientCardUpdate,
    *,
    partner_id: str | None = None,
    with_verification: bool = False,
    user_id: str | None = None,
) -> ClientRead:
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    update_data = data.model_dump(exclude_unset=True)
    # Статус меняем только через статус-машину: она проверяет допустимость
    # перехода, требует комментарий для остановок и пишет историю.
    requested_status = update_data.pop("status", None)
    status_comment = update_data.pop("comment", None)
    if preparation_mode := update_data.get("document_preparation_mode"):
        update_data["document_preparation_mode"] = preparation_mode.value
    if client_type := update_data.get("type"):
        update_data["type"] = client_type.value
    court_date_changed = "court_procedure_date" in update_data
    previous_case_number = client.case_number
    for key, value in update_data.items():
        if hasattr(client, key):
            setattr(client, key, value)
    case_number_changed = "case_number" in update_data and client.case_number != previous_case_number

    await session.flush()

    if requested_status is not None:
        await _apply_status_change(
            session,
            client_id,
            requested_status,
            user_id,
            comment=status_comment,
            partner_id=partner_id,
        )
        await session.flush()

    partner = await session.get(Partner, client.partner_id)

    if case_number_changed:
        from app.integrations.bitrix24.clients import schedule_client_case_number_update

        await schedule_client_case_number_update(session, client)

    if court_date_changed and client.court_procedure_date:
        from app.services.finance_service import recalculate_due_date

        await recalculate_due_date(session, client, partner)

    # updated_at обновляется server-side (onupdate=func.now()) при любом UPDATE,
    # поэтому обновляем его после всех изменений клиента (включая планирование
    # синхронизации с Битрикс24), иначе обращение к нему сделает лишний IO.
    await session.refresh(client, ["updated_at"])

    audit_log(action="update_client", target_id=str(client.id), target_type="client", details=update_data)
    logger.info(
        "client_updated",
        client_id=str(client.id),
        fields=list(update_data.keys()),
        court_date_changed=court_date_changed,
    )
    reads = await _build_reads(session, [client], with_verification=with_verification)
    return reads[0]


async def set_client_arbitration_manager(
    session: AsyncSession,
    client_id: str,
    manager_id: uuid.UUID | None,
    *,
    with_verification: bool = False,
    user_id: str | None = None,
) -> ClientRead:
    """Выбор АУ в карточке клиента. ``None`` снимает назначение.

    Отдельная операция, а не поле в общем обновлении клиента: так партнёр
    не может назначить управляющего через свой PUT /clients/{id}.
    """
    client = await session.get(Client, client_id)
    if not client or client.deleted_at is not None:
        raise NotFound("Client not found")

    if manager_id is not None:
        manager = await session.get(ArbitrationManager, manager_id)
        if manager is None:
            raise NotFound("Арбитражный управляющий не найден")
        if manager.is_archived:
            raise BadRequest("Арбитражный управляющий в архиве — выберите другого или верните его из архива")

    client.arbitration_manager_id = manager_id
    await session.flush()
    await session.refresh(client, ["updated_at"])

    audit_log(
        action="set_client_arbitration_manager",
        user_id=user_id,
        target_id=str(client.id),
        target_type="client",
        details={"arbitration_manager_id": str(manager_id) if manager_id else None},
    )
    reads = await _build_reads(session, [client], with_verification=with_verification)
    return reads[0]


async def delete_client(
    session: AsyncSession,
    client_id: str,
    *,
    partner_id: str | None = None,
) -> None:
    client = await session.get(Client, client_id)
    if not client:
        raise NotFound("Client not found")
    if partner_id and str(client.partner_id) != partner_id:
        raise NotFound("Client not found")

    from sqlalchemy import delete as sa_delete

    from app.models.client_status_log import ClientStatusLog
    from app.models.court_fee import CourtFee
    from app.models.file_upload import FileUpload
    from app.models.task import Task

    await session.execute(sa_delete(Task).where(Task.client_id == client.id))
    await session.execute(sa_delete(CourtFee).where(CourtFee.client_id == client.id))
    await session.execute(sa_delete(FileUpload).where(FileUpload.client_id == client.id))
    await session.execute(sa_delete(ClientStatusLog).where(ClientStatusLog.client_id == client.id))

    audit_log(action="delete_client", target_id=str(client.id), target_type="client")
    logger.info("client_deleted", client_id=str(client.id))
    await session.delete(client)
    await session.flush()


async def get_client_stats(session: AsyncSession, partner_id: str) -> ClientStats:
    base = select(func.count()).where(Client.deleted_at.is_(None), Client.partner_id == partner_id)

    total = (await session.execute(base)).scalar() or 0
    before_court = (await session.execute(base.where(Client.type == "before_court"))).scalar() or 0
    in_court = (await session.execute(base.where(Client.type == "in_court"))).scalar() or 0
    completed = (await session.execute(base.where(Client.status.in_(COMPLETED_STATUSES)))).scalar() or 0

    new_this_week = (
        await session.execute(base.where(Client.created_at >= func.now() - text("interval '7 days'")))
    ).scalar() or 0

    return ClientStats(
        total=total,
        before_court=before_court,
        in_court=in_court,
        completed=completed,
        new_this_week=new_this_week,
    )
