from __future__ import annotations

import re
import uuid
from contextlib import suppress
from datetime import UTC, date, datetime, timedelta
from typing import Any

import structlog
from sqlalchemy import and_, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.integrations.bitrix24.client import Bitrix24Client, Bitrix24Error
from app.integrations.bitrix24.oauth import refresh_installation_tokens
from app.integrations.bitrix24.partners import PARTNER_ENTITY_TYPE, active_installation
from app.integrations.bitrix24.preparation_notice import schedule_preparation_notice
from app.integrations.bitrix24.token_storage import decrypt_token
from app.models.bitrix_installation import BitrixInstallation
from app.models.bitrix_sync import BitrixEntityMap, BitrixInboundEvent, BitrixOutboxOperation
from app.models.client import Client
from app.models.enums import ClientType
from app.models.partner import Partner
from app.services.audit import audit_log
from app.services.status_catalog import normalize_status

logger = structlog.get_logger()

CLIENT_CONTACT_ENTITY_TYPE = "client_contact"
CLIENT_DEAL_ENTITY_TYPE = "client_deal"
CLIENT_DEAL_UPDATE_ENTITY_TYPE = "client_deal_update"
CLIENT_CONTACT_CREATE_METHOD = "crm.contact.add"
CLIENT_DEAL_CREATE_METHOD = "crm.deal.add"
CLIENT_DEAL_UPDATE_METHOD = "crm.deal.update"
CLIENT_DEAL_CATEGORY_ID = settings.BITRIX_DEAL_CATEGORY_ID
CLIENT_DEAL_STAGE_ID = f"C{CLIENT_DEAL_CATEGORY_ID}:NEW"
CLIENT_SUPPORT_DEAL_CATEGORY_ID = settings.BITRIX_SUPPORT_DEAL_CATEGORY_ID
CLIENT_SUPPORT_DEAL_STAGE_ID = settings.BITRIX_SUPPORT_DEAL_STAGE_ID
CLIENT_DEAL_CATEGORY_IDS = {
    CLIENT_DEAL_CATEGORY_ID,
    CLIENT_SUPPORT_DEAL_CATEGORY_ID,
}
CLIENT_UID_FIELD = "UF_CRM_P24_CUID_ITN"
SELF_ORIGINATOR_ID = "partner_cabinet"
CLIENT_DEAL_ADD_EVENT = "ONCRMDEALADD"
CLIENT_DEAL_UPDATE_EVENT = "ONCRMDEALUPDATE"
CLIENT_DEAL_EVENTS = {CLIENT_DEAL_ADD_EVENT, CLIENT_DEAL_UPDATE_EVENT}
CLIENT_EVENT_HANDLER = "https://finzdorovie.ru/api/v1/integrations/bitrix24/handler"
CLIENT_DEAL_FIELDS = {
    "region": "UF_CRM_DEAL_YRITECH_CLIENT_REGION",
    "arbitrage_court": "UF_CRM_DEAL_YRITECH_ARBITRAGE_COURT",
    "case_number": "UF_CRM_DEAL_YRITECH_CASE_NUMBER",
    "court_date": "UF_CRM_DEAL_YRITECH_COURT_DATE",
    "client_type": "UF_CRM_DEAL_YRITECH_CLIENT_TYPE",
    "client_status": "UF_CRM_DEAL_YRITECH_CLIENT_STATUS",
}


def extract_client_deal_event_reference(event_name: str, payload: dict[str, Any]) -> str | None:
    if event_name.upper() not in CLIENT_DEAL_EVENTS:
        return None
    data = payload.get("data")
    if isinstance(data, dict):
        fields = data.get("FIELDS") or data.get("fields")
        if isinstance(fields, dict) and (fields.get("ID") or fields.get("id")):
            return str(fields.get("ID") or fields.get("id"))
    for key in ("data[FIELDS][ID]", "data[fields][id]"):
        if payload.get(key):
            return str(payload[key])
    return None


def _split_full_name(full_name: str) -> tuple[str, str | None, str | None]:
    parts = full_name.strip().split()
    if not parts:
        return "Клиент", None, None
    last_name = parts[0]
    name = parts[1] if len(parts) > 1 else None
    second_name = " ".join(parts[2:]) if len(parts) > 2 else None
    return last_name, name, second_name


def build_client_contact_payload(client: Client) -> dict[str, Any]:
    last_name, name, second_name = _split_full_name(client.full_name)
    fields: dict[str, Any] = {
        "LAST_NAME": last_name,
        "ORIGINATOR_ID": SELF_ORIGINATOR_ID,
        "ORIGIN_ID": str(client.id),
        CLIENT_UID_FIELD: str(client.id),
    }
    optional: dict[str, Any] = {
        "NAME": name,
        "SECOND_NAME": second_name,
        "BIRTHDATE": client.date_of_birth.isoformat() if client.date_of_birth else None,
        "PHONE": [{"VALUE": client.phone, "VALUE_TYPE": "WORK"}] if client.phone else None,
        "EMAIL": [{"VALUE": client.email, "VALUE_TYPE": "WORK"}] if client.email else None,
    }
    fields.update({key: value for key, value in optional.items() if value})
    return {"fields": fields}


def client_deal_route(client_type: str) -> tuple[int, str]:
    """Return the Bitrix24 deal pipeline and initial stage for a client."""
    if client_type == ClientType.BEFORE_COURT.value:
        return CLIENT_SUPPORT_DEAL_CATEGORY_ID, CLIENT_SUPPORT_DEAL_STAGE_ID
    return CLIENT_DEAL_CATEGORY_ID, CLIENT_DEAL_STAGE_ID


def build_client_deal_payload(client: Client, partner_item_id: str, contact_id: str) -> dict[str, Any]:
    category_id, stage_id = client_deal_route(client.type)
    fields: dict[str, Any] = {
        "TITLE": f"Клиент: {client.full_name}",
        "CATEGORY_ID": category_id,
        "STAGE_ID": stage_id,
        "CONTACT_ID": contact_id,
        f"PARENT_ID_{settings.BITRIX_SMART_PROCESS_ENTITY_TYPE_ID}": partner_item_id,
        "ORIGINATOR_ID": SELF_ORIGINATOR_ID,
        "ORIGIN_ID": str(client.id),
        CLIENT_UID_FIELD: str(client.id),
        CLIENT_DEAL_FIELDS["client_type"]: client.type,
        CLIENT_DEAL_FIELDS["client_status"]: client.status,
    }
    optional: dict[str, Any] = {
        CLIENT_DEAL_FIELDS["region"]: client.region,
        CLIENT_DEAL_FIELDS["arbitrage_court"]: client.arbitrage_court,
        CLIENT_DEAL_FIELDS["case_number"]: client.case_number,
        CLIENT_DEAL_FIELDS["court_date"]: client.court_procedure_date.isoformat()
        if client.court_procedure_date
        else None,
    }
    fields.update({key: value for key, value in optional.items() if value})
    return {"fields": fields}


async def _has_mapping(db: AsyncSession, client_id: uuid.UUID, member_id: str, entity_type: str) -> bool:
    return (
        await db.scalar(
            select(BitrixEntityMap.id).where(
                BitrixEntityMap.member_id == member_id,
                BitrixEntityMap.local_entity_type == entity_type,
                BitrixEntityMap.local_entity_id == client_id,
            )
        )
        is not None
    )


async def schedule_client_creation(
    db: AsyncSession,
    client: Client,
    *,
    partner: Partner | None = None,
    retry: bool = False,
) -> bool:
    """Queue the contact projection; its completion queues the dependent deal."""
    installation = await active_installation(db)
    if installation is None:
        client.bitrix_sync_status = "not_scheduled"
        client.bitrix_sync_error_code = "INSTALLATION_NOT_FOUND"
        return False
    if client.bitrix_deal_id or await _has_mapping(db, client.id, installation.member_id, CLIENT_DEAL_ENTITY_TYPE):
        client.bitrix_sync_status = "synced"
        client.bitrix_sync_error_code = None
        return False

    partner = partner or await db.get(Partner, client.partner_id)
    if partner is None or not partner.bitrix_partner_item_id:
        client.bitrix_sync_status = "pending"
        client.bitrix_sync_error_code = "PARTNER_NOT_SYNCED"
        client.bitrix_sync_requested_at = datetime.now(UTC)
        await db.flush()
        return False

    if client.bitrix_contact_id:
        await enqueue_client_deal(
            db,
            client=client,
            partner=partner,
            member_id=installation.member_id,
            contact_id=client.bitrix_contact_id,
            retry=retry,
        )
        client.bitrix_sync_status = "pending"
        client.bitrix_sync_error_code = None
        client.bitrix_sync_requested_at = datetime.now(UTC)
        await db.flush()
        return True

    operation_key = f"client:contact:{client.id}:v1"
    operation = await db.scalar(
        select(BitrixOutboxOperation).where(
            BitrixOutboxOperation.member_id == installation.member_id,
            BitrixOutboxOperation.operation_key == operation_key,
        )
    )
    if operation is not None:
        if retry and operation.status == "failed":
            operation.status = "pending"
            operation.attempts = 0
            operation.error_code = None
            operation.next_attempt_at = None
            operation.locked_at = None
            operation.completed_at = None
            operation.result_reference = None
        elif operation.status in {"pending", "processing", "retry", "completed"}:
            return False
    else:
        await db.execute(
            insert(BitrixOutboxOperation)
            .values(
                id=uuid.uuid4(),
                member_id=installation.member_id,
                operation_key=operation_key,
                local_entity_type=CLIENT_CONTACT_ENTITY_TYPE,
                local_entity_id=client.id,
                bitrix_method=CLIENT_CONTACT_CREATE_METHOD,
                payload=build_client_contact_payload(client),
                correlation_id=uuid.uuid4(),
                max_attempts=settings.BITRIX_OUTBOX_MAX_ATTEMPTS,
            )
            .on_conflict_do_nothing(constraint="uq_bitrix_outbox_operation_key")
        )

    client.bitrix_sync_status = "pending"
    client.bitrix_sync_error_code = None
    client.bitrix_sync_requested_at = datetime.now(UTC)
    await db.flush()
    return True


async def enqueue_client_deal(
    db: AsyncSession,
    *,
    client: Client,
    partner: Partner,
    member_id: str,
    contact_id: str,
    retry: bool = False,
) -> None:
    operation_key = f"client:deal:{client.id}:v1"
    operation = await db.scalar(
        select(BitrixOutboxOperation).where(
            BitrixOutboxOperation.member_id == member_id,
            BitrixOutboxOperation.operation_key == operation_key,
        )
    )
    if operation is not None:
        if retry and operation.status == "failed":
            operation.status = "pending"
            operation.attempts = 0
            operation.error_code = None
            operation.next_attempt_at = None
            operation.locked_at = None
            operation.completed_at = None
            operation.result_reference = None
        return
    await db.execute(
        insert(BitrixOutboxOperation)
        .values(
            id=uuid.uuid4(),
            member_id=member_id,
            operation_key=operation_key,
            local_entity_type=CLIENT_DEAL_ENTITY_TYPE,
            local_entity_id=client.id,
            bitrix_method=CLIENT_DEAL_CREATE_METHOD,
            payload=build_client_deal_payload(client, partner.bitrix_partner_item_id or "", contact_id),
            correlation_id=uuid.uuid4(),
            max_attempts=settings.BITRIX_OUTBOX_MAX_ATTEMPTS,
        )
        .on_conflict_do_nothing(constraint="uq_bitrix_outbox_operation_key")
    )


async def _linked_client_deal_id(db: AsyncSession, client: Client) -> str | None:
    if client.bitrix_deal_id:
        return client.bitrix_deal_id
    return await db.scalar(
        select(BitrixEntityMap.bitrix_entity_id)
        .where(
            BitrixEntityMap.local_entity_type == CLIENT_DEAL_ENTITY_TYPE,
            BitrixEntityMap.local_entity_id == client.id,
        )
        .limit(1)
    )


async def schedule_client_case_number_update(db: AsyncSession, client: Client) -> bool:
    """Queue an outbound case-number update for an already linked deal.

    The payload carries only the deal id: the value is rebuilt from the current
    client row right before the Bitrix call, so coalesced updates cannot send a
    stale case number. Existing pending/retry operations are reused; an update
    that is already processing gets a fresh follow-up operation.
    """
    installation = await active_installation(db)
    if installation is None:
        return False

    deal_id = await _linked_client_deal_id(db, client)
    if not deal_id:
        # The initial deal projection already contains the case number.
        return False

    pending = await db.scalar(
        select(BitrixOutboxOperation)
        .where(
            BitrixOutboxOperation.member_id == installation.member_id,
            BitrixOutboxOperation.local_entity_type == CLIENT_DEAL_UPDATE_ENTITY_TYPE,
            BitrixOutboxOperation.local_entity_id == client.id,
            BitrixOutboxOperation.status.in_(("pending", "retry")),
        )
        .order_by(BitrixOutboxOperation.created_at)
        .limit(1)
    )
    if pending is None:
        await db.execute(
            insert(BitrixOutboxOperation)
            .values(
                id=uuid.uuid4(),
                member_id=installation.member_id,
                operation_key=f"client:deal:update:{client.id}:{uuid.uuid4()}",
                local_entity_type=CLIENT_DEAL_UPDATE_ENTITY_TYPE,
                local_entity_id=client.id,
                bitrix_method=CLIENT_DEAL_UPDATE_METHOD,
                payload={"deal_id": deal_id},
                correlation_id=uuid.uuid4(),
                max_attempts=settings.BITRIX_OUTBOX_MAX_ATTEMPTS,
            )
            .on_conflict_do_nothing(constraint="uq_bitrix_outbox_operation_key")
        )
    else:
        pending.payload = {"deal_id": deal_id}

    client.bitrix_sync_status = "pending"
    client.bitrix_sync_error_code = None
    client.bitrix_sync_requested_at = datetime.now(UTC)
    await db.flush()
    return True


async def _installation_token(db: AsyncSession, installation: BitrixInstallation) -> str:
    expires_at = installation.token_expires_at
    if expires_at is not None:
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)
        if expires_at <= datetime.now(UTC) + timedelta(minutes=2):
            return await refresh_installation_tokens(db, installation)
    return await decrypt_token(db, installation.access_token_encrypted)


def _parse_date(value: Any) -> date | None:
    if not value:
        return None
    with suppress(ValueError):
        return date.fromisoformat(str(value)[:10])
    return None


def _first_communication(value: Any, *, max_length: int) -> str | None:
    if not isinstance(value, list):
        return None
    for item in value:
        if isinstance(item, dict) and item.get("VALUE"):
            return str(item["VALUE"]).strip()[:max_length] or None
    return None


def _remote_full_name(contact: dict[str, Any]) -> str:
    return " ".join(
        str(contact.get(field) or "").strip()
        for field in ("LAST_NAME", "NAME", "SECOND_NAME")
        if str(contact.get(field) or "").strip()
    )


def _valid_enum_value(value: Any, enum_type: type[ClientType]) -> str | None:
    candidate = str(value or "").strip()
    return candidate if candidate in {item.value for item in enum_type} else None


_DEAL_TITLE_PREFIXES = ("клиент:", "лкп -", "лкп-", "лкп —")
_DUPLICATE_CASE_MIN_KEY = 8


def _clean_deal_title(value: Any) -> str:
    """Return a plain client name from a manually created deal title."""
    text = str(value or "").strip()
    lowered = text.casefold()
    for prefix in _DEAL_TITLE_PREFIXES:
        if lowered.startswith(prefix):
            text = text[len(prefix) :].strip()
            break
    text = re.sub(r"\([^)]*\)", " ", text)
    return " ".join(text.split())


def _case_key(value: Any) -> str:
    normalized = str(value or "").upper().replace("Ё", "Е")
    return re.sub(r"[^0-9A-ZА-Я]", "", normalized)


async def _find_duplicate_client(db: AsyncSession, deal: dict[str, Any]) -> Client | None:
    """Find the cabinet client that already owns the deal's case number."""
    key = _case_key(deal.get(CLIENT_DEAL_FIELDS["case_number"]))
    if len(key) < _DUPLICATE_CASE_MIN_KEY:
        return None
    rows = (
        await db.execute(
            select(Client.id, Client.case_number).where(
                Client.deleted_at.is_(None),
                Client.case_number.isnot(None),
            )
        )
    ).all()
    for client_id, case_number in rows:
        if _case_key(case_number) == key:
            return await db.get(Client, client_id)
    return None


async def _ensure_deal_contact(
    remote: Bitrix24Client,
    deal: dict[str, Any],
    receipt: BitrixInboundEvent,
) -> str | None:
    """Create and link a contact for a deal created manually without one."""
    full_name = _clean_deal_title(deal.get("TITLE"))
    if len(full_name.split()) < 2:
        return None
    last_name, name, second_name = _split_full_name(full_name)
    fields: dict[str, Any] = {
        "LAST_NAME": last_name,
        "ORIGINATOR_ID": SELF_ORIGINATOR_ID,
        "ORIGIN_ID": receipt.remote_entity_id,
    }
    if name:
        fields["NAME"] = name
    if second_name:
        fields["SECOND_NAME"] = second_name
    created = await remote.call(CLIENT_CONTACT_CREATE_METHOD, {"fields": fields})
    contact_id = str(created or "").strip()
    if not contact_id:
        return None
    await remote.call(
        CLIENT_DEAL_UPDATE_METHOD,
        {"id": receipt.remote_entity_id, "fields": {"CONTACT_ID": contact_id}},
    )
    deal["CONTACT_ID"] = contact_id
    return contact_id


async def _complete_duplicate_deal(
    db: AsyncSession,
    *,
    remote: Bitrix24Client,
    receipt: BitrixInboundEvent,
    client: Client,
    deal_category_id: int,
) -> bool:
    """Park a manually created duplicate deal and keep one client per case."""
    now = datetime.now(UTC)
    await db.execute(
        insert(BitrixEntityMap)
        .values(
            id=uuid.uuid4(),
            member_id=receipt.member_id,
            local_entity_type=CLIENT_DEAL_ENTITY_TYPE,
            local_entity_id=client.id,
            bitrix_entity_type="crm_deal",
            bitrix_entity_id=receipt.remote_entity_id,
            sync_version=1,
            last_synced_at=now,
            last_verified_at=now,
        )
        .on_conflict_do_nothing()
    )
    comment = (
        f"Карточка-дубль: клиент «{client.full_name}» уже ведётся в кабинете партнёра "
        f"(дело {client.case_number or '—'}). Карточка переведена в стадию «Дубль»."
    )
    try:
        await remote.call(
            "crm.timeline.comment.add",
            {
                "fields": {
                    "ENTITY_ID": receipt.remote_entity_id,
                    "ENTITY_TYPE": "deal",
                    "COMMENT": comment,
                }
            },
        )
        if deal_category_id == CLIENT_DEAL_CATEGORY_ID:
            await remote.call(
                CLIENT_DEAL_UPDATE_METHOD,
                {
                    "id": receipt.remote_entity_id,
                    "fields": {"STAGE_ID": settings.BITRIX_DUPLICATE_DEAL_STAGE_ID},
                },
            )
    except Bitrix24Error:
        logger.warning("duplicate_deal_marking_failed", deal_id=receipt.remote_entity_id)

    await _supersede_failed_receipts(db, receipt, processed_at=now)
    receipt.status = "completed"
    receipt.error_code = None
    receipt.processed_at = now
    receipt.attempts += 1
    audit_log(
        action="duplicate_deal_linked_from_bitrix",
        target_id=str(client.id),
        target_type="client",
        details={"bitrix_deal_id": receipt.remote_entity_id},
    )
    return True


def _mark_inbound_failure(receipt: BitrixInboundEvent, code: str) -> bool:
    receipt.status = "failed"
    receipt.error_code = code[:100]
    receipt.attempts += 1
    return False


async def _supersede_failed_receipts(
    db: AsyncSession,
    receipt: BitrixInboundEvent,
    *,
    processed_at: datetime,
) -> None:
    """Keep one current attention item per remote deal."""
    await db.execute(
        update(BitrixInboundEvent)
        .where(
            BitrixInboundEvent.id != receipt.id,
            BitrixInboundEvent.member_id == receipt.member_id,
            BitrixInboundEvent.remote_entity_type == CLIENT_DEAL_ENTITY_TYPE,
            BitrixInboundEvent.remote_entity_id == receipt.remote_entity_id,
            BitrixInboundEvent.status == "failed",
        )
        .values(status="ignored", error_code=None, processed_at=processed_at)
    )


async def _ignore_current_state(db: AsyncSession, receipt: BitrixInboundEvent) -> bool:
    """Close this receipt and any obsolete warnings for the same remote deal."""
    now = datetime.now(UTC)
    await _supersede_failed_receipts(db, receipt, processed_at=now)
    receipt.status = "ignored"
    receipt.error_code = None
    receipt.processed_at = now
    receipt.attempts += 1
    return True


async def _mark_current_state_failure(
    db: AsyncSession,
    receipt: BitrixInboundEvent,
    code: str,
) -> bool:
    now = datetime.now(UTC)
    await _supersede_failed_receipts(db, receipt, processed_at=now)
    return _mark_inbound_failure(receipt, code)


async def _complete_existing_client_update(
    db: AsyncSession,
    *,
    receipt: BitrixInboundEvent,
    client: Client,
    partner: Partner,
) -> bool:
    """Apply a Bitrix deal partner change to an already imported client."""
    now = datetime.now(UTC)
    previous_partner_id = client.partner_id
    client.partner_id = partner.id
    client.bitrix_sync_status = "synced"
    client.bitrix_sync_error_code = None
    client.bitrix_synced_at = now

    if previous_partner_id != partner.id:
        from app.models.court_fee import CourtFee

        await db.execute(
            update(CourtFee)
            .where(CourtFee.client_id == client.id, CourtFee.deleted_at.is_(None))
            .values(partner_id=partner.id)
        )

    await _supersede_failed_receipts(db, receipt, processed_at=now)
    receipt.status = "completed"
    receipt.error_code = None
    receipt.processed_at = now
    receipt.attempts += 1
    audit_log(
        action="update_client_partner_from_bitrix",
        target_id=str(client.id),
        target_type="client",
        details={
            "previous_partner_id": str(previous_partner_id),
            "partner_id": str(partner.id),
            "bitrix_deal_id": receipt.remote_entity_id,
        },
    )
    return True


async def is_unmanaged_deal(remote: Bitrix24Client, deal_id: str) -> bool:
    """Only cabinet pipelines with an explicitly selected partner are managed."""
    deal = await remote.call("crm.deal.get", {"ID": deal_id})
    if not isinstance(deal, dict):
        raise Bitrix24Error("INVALID_DEAL_RESPONSE", "Bitrix24 did not return a deal")
    try:
        category = int(deal.get("CATEGORY_ID"))
    except (TypeError, ValueError):
        raise Bitrix24Error("INVALID_DEAL_RESPONSE", "Bitrix24 did not return a deal category") from None
    return category not in CLIENT_DEAL_CATEGORY_IDS or not deal.get(
        f"PARENT_ID_{settings.BITRIX_SMART_PROCESS_ENTITY_TYPE_ID}"
    )


async def process_client_deal_add_event(db: AsyncSession, receipt: BitrixInboundEvent) -> bool:
    """Create or relink a cabinet client from a managed deal pipeline event."""
    receipt.status = "processing"
    receipt.error_code = None
    await db.flush()
    if receipt.remote_entity_type != CLIENT_DEAL_ENTITY_TYPE or not receipt.remote_entity_id:
        receipt.status = "ignored"
        receipt.processed_at = datetime.now(UTC)
        return True

    existing_mapping = await db.scalar(
        select(BitrixEntityMap).where(
            BitrixEntityMap.member_id == receipt.member_id,
            BitrixEntityMap.local_entity_type == CLIENT_DEAL_ENTITY_TYPE,
            BitrixEntityMap.bitrix_entity_type == "crm_deal",
            BitrixEntityMap.bitrix_entity_id == receipt.remote_entity_id,
        )
    )
    existing_client = await db.get(Client, existing_mapping.local_entity_id) if existing_mapping is not None else None

    installation = await db.get(BitrixInstallation, receipt.member_id)
    if installation is None:
        return await _mark_current_state_failure(db, receipt, "INSTALLATION_NOT_FOUND")
    deal_loaded = False
    try:
        token = await _installation_token(db, installation)
        async with Bitrix24Client(installation.client_endpoint, token) as remote:
            deal = await remote.call("crm.deal.get", {"ID": receipt.remote_entity_id})
            if not isinstance(deal, dict):
                return await _mark_current_state_failure(db, receipt, "INVALID_DEAL_RESPONSE")
            deal_loaded = True
            try:
                deal_category_id = int(deal.get("CATEGORY_ID"))
            except (TypeError, ValueError):
                deal_category_id = -1
            if deal_category_id not in CLIENT_DEAL_CATEGORY_IDS:
                return await _ignore_current_state(db, receipt)
            if existing_client is None and str(deal.get("ORIGINATOR_ID") or "").lower() == SELF_ORIGINATOR_ID:
                return await _ignore_current_state(db, receipt)
            # A parked duplicate keeps its link to the client but must not touch it.
            if str(deal.get("STAGE_ID") or "") == settings.BITRIX_DUPLICATE_DEAL_STAGE_ID:
                return await _ignore_current_state(db, receipt)

            partner_remote_id = deal.get(f"PARENT_ID_{settings.BITRIX_SMART_PROCESS_ENTITY_TYPE_ID}")
            if not partner_remote_id:
                # A deal without a partner cannot become a cabinet client. In the
                # arbitration pipeline such cards are created manually and deserve a
                # visible actionable item; the support pipeline legitimately holds
                # pre-court clients and waits silently until a partner is selected.
                if deal_category_id == CLIENT_DEAL_CATEGORY_ID:
                    return await _mark_current_state_failure(db, receipt, "PARTNER_NOT_LINKED")
                if existing_client is None:
                    return await _ignore_current_state(db, receipt)
                return await _mark_current_state_failure(db, receipt, "PARTNER_NOT_LINKED")
            partner_mapping = await db.scalar(
                select(BitrixEntityMap).where(
                    BitrixEntityMap.member_id == receipt.member_id,
                    BitrixEntityMap.local_entity_type == PARTNER_ENTITY_TYPE,
                    BitrixEntityMap.bitrix_entity_id == str(partner_remote_id),
                )
            )
            if partner_mapping is None:
                return await _mark_current_state_failure(db, receipt, "PARTNER_NOT_FOUND")
            partner = await db.get(Partner, partner_mapping.local_entity_id)
            if partner is None:
                return await _mark_current_state_failure(db, receipt, "PARTNER_NOT_FOUND")

            if existing_client is not None:
                await schedule_preparation_notice(
                    db,
                    client=existing_client,
                    member_id=receipt.member_id,
                    deal_id=receipt.remote_entity_id,
                    category_id=deal_category_id,
                    stage_id=deal.get("STAGE_ID"),
                )
                return await _complete_existing_client_update(
                    db,
                    receipt=receipt,
                    client=existing_client,
                    partner=partner,
                )

            # Manually created cards often duplicate a client that is already in
            # the cabinet. Link instead of creating a second client.
            duplicate = await _find_duplicate_client(db, deal)
            if duplicate is not None:
                if duplicate.partner_id != partner.id:
                    return await _mark_current_state_failure(db, receipt, "DUPLICATE_CASE_NUMBER")
                return await _complete_duplicate_deal(
                    db,
                    remote=remote,
                    receipt=receipt,
                    client=duplicate,
                    deal_category_id=deal_category_id,
                )

            contact_id = str(deal.get("CONTACT_ID") or "").strip()
            if not contact_id or contact_id == "0":
                contact_id = await _ensure_deal_contact(remote, deal, receipt) or ""
                if not contact_id:
                    return await _mark_current_state_failure(db, receipt, "CONTACT_NOT_LINKED")
            existing_contact = await db.scalar(
                select(BitrixEntityMap.id).where(
                    BitrixEntityMap.member_id == receipt.member_id,
                    BitrixEntityMap.bitrix_entity_type == "crm_contact",
                    BitrixEntityMap.bitrix_entity_id == contact_id,
                )
            )
            if existing_contact is not None:
                return await _mark_current_state_failure(db, receipt, "CONTACT_ALREADY_LINKED")
            contact = await remote.call("crm.contact.get", {"ID": contact_id})
            if not isinstance(contact, dict):
                return await _mark_current_state_failure(db, receipt, "INVALID_CONTACT_RESPONSE")
    except Bitrix24Error as exc:
        if (
            not deal_loaded
            and exc.status_code in {400, 404}
            and exc.code.strip() in {"", "HTTP_400", "HTTP_404"}
            and exc.description.strip().casefold() == "not found"
        ):
            return await _ignore_current_state(db, receipt)
        return await _mark_current_state_failure(db, receipt, exc.code)

    full_name = _remote_full_name(contact)
    client_type = _valid_enum_value(deal.get(CLIENT_DEAL_FIELDS["client_type"]), ClientType)
    # Старые коды из CRM (documents_decision, restructuring, realization)
    # приводим к новым через алиасы, а не отбрасываем сделку.
    client_status = normalize_status(deal.get(CLIENT_DEAL_FIELDS["client_status"]))
    if not full_name:
        return await _mark_current_state_failure(db, receipt, "CLIENT_NAME_REQUIRED")
    if client_type is None:
        return await _mark_current_state_failure(db, receipt, "CLIENT_TYPE_REQUIRED")
    if client_status is None:
        return await _mark_current_state_failure(db, receipt, "CLIENT_STATUS_REQUIRED")

    now = datetime.now(UTC)
    client = Client(
        partner_id=partner.id,
        type=client_type,
        status=client_status.value,
        full_name=full_name[:255],
        date_of_birth=_parse_date(contact.get("BIRTHDATE")),
        phone=_first_communication(contact.get("PHONE"), max_length=20),
        email=_first_communication(contact.get("EMAIL"), max_length=255),
        region=str(deal.get(CLIENT_DEAL_FIELDS["region"]) or "").strip()[:100] or None,
        arbitrage_court=str(deal.get(CLIENT_DEAL_FIELDS["arbitrage_court"]) or "").strip()[:255] or None,
        case_number=str(deal.get(CLIENT_DEAL_FIELDS["case_number"]) or "").strip()[:50] or None,
        court_procedure_date=_parse_date(deal.get(CLIENT_DEAL_FIELDS["court_date"])),
        bitrix_sync_status="synced",
        bitrix_contact_id=contact_id,
        bitrix_deal_id=receipt.remote_entity_id,
        bitrix_synced_at=now,
    )
    db.add(client)
    await db.flush()
    for local_type, remote_type, remote_id in (
        (CLIENT_CONTACT_ENTITY_TYPE, "crm_contact", contact_id),
        (CLIENT_DEAL_ENTITY_TYPE, "crm_deal", receipt.remote_entity_id),
    ):
        await db.execute(
            insert(BitrixEntityMap)
            .values(
                id=uuid.uuid4(),
                member_id=receipt.member_id,
                local_entity_type=local_type,
                local_entity_id=client.id,
                bitrix_entity_type=remote_type,
                bitrix_entity_id=remote_id,
                sync_version=1,
                last_synced_at=now,
                last_verified_at=now,
            )
            .on_conflict_do_nothing()
        )

    from app.services.finance_service import create_court_fee_for_client

    await create_court_fee_for_client(db, client, partner)
    receipt.status = "completed"
    receipt.error_code = None
    receipt.processed_at = now
    receipt.attempts += 1
    await _supersede_failed_receipts(db, receipt, processed_at=now)
    audit_log(action="import_client_from_bitrix", target_id=str(client.id), target_type="client")
    return True


async def retry_client_deal_events(db: AsyncSession, *, limit: int = 25) -> tuple[int, int]:
    retryable_errors = {
        "TIMEOUT",
        "TRANSPORT_ERROR",
        "QUERY_LIMIT_EXCEEDED",
        "OPERATION_TIME_LIMIT",
        "INTERNAL_SERVER_ERROR",
    }
    receipts = list(
        (
            await db.scalars(
                select(BitrixInboundEvent)
                .where(
                    BitrixInboundEvent.remote_entity_type == CLIENT_DEAL_ENTITY_TYPE,
                    or_(
                        BitrixInboundEvent.status == "received",
                        and_(
                            BitrixInboundEvent.status == "failed",
                            BitrixInboundEvent.error_code.in_(retryable_errors),
                            BitrixInboundEvent.attempts < settings.BITRIX_OUTBOX_MAX_ATTEMPTS,
                        ),
                    ),
                )
                .order_by(BitrixInboundEvent.created_at)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        ).all()
    )
    completed = 0
    for receipt in receipts:
        if await process_client_deal_add_event(db, receipt):
            completed += 1
    await db.commit()
    return len(receipts), completed
