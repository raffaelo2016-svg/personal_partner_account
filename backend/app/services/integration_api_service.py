"""Логика API интеграции: токены, курсоры, выдача изменений, точечное чтение.

Контракт описан в ТЗ (разделы 3 и 4). Чтение идёт из журнала ``client_changes``
в порядке ``(txid, id)`` и только до подтверждённой границы
``pg_snapshot_xmin(pg_current_snapshot())``: так поздно завершившаяся
транзакция не окажется за уже выданным курсором.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.integration_errors import IntegrationApiError
from app.core.security import ALGORITHM, verify_password
from app.models.client_snapshot import ClientSnapshot
from app.models.integration_client import IntegrationClient

CURSOR_VERSION = 1

DELTA_SQL = """
WITH watermark AS (
    SELECT pg_snapshot_xmin(pg_current_snapshot()) AS xmin
)
SELECT
    ch.txid::text AS txid,
    ch.id AS position,
    ch.client_id::text AS client_id,
    ch.revision AS revision,
    ch.operation AS operation,
    ch.full_name AS full_name,
    ch.inn AS inn,
    ch.case_number AS case_number,
    ch.reason AS reason
FROM client_changes ch, watermark w
WHERE ch.txid < w.xmin
  AND (ch.txid, ch.id) > (CAST(:cursor_txid AS text)::xid8, CAST(:cursor_position AS bigint))
ORDER BY ch.txid, ch.id
LIMIT :limit
"""

OLDEST_SQL = """
SELECT txid::text AS txid, id
FROM client_changes
ORDER BY txid, id
LIMIT 1
"""

BATCH_SQL = """
SELECT
    c.id::text AS client_id,
    c.revision AS revision,
    c.full_name AS full_name,
    c.inn AS inn,
    c.case_number AS case_number,
    c.deleted_at AS deleted_at
FROM clients c
JOIN partners p ON p.id = c.partner_id
WHERE c.id = ANY(CAST(:ids AS uuid[]))
  AND p.status = 'active'
  AND p.deleted_at IS NULL
"""


def capabilities() -> dict[str, Any]:
    return {
        "api_version": settings.INTEGRATION_API_VERSION,
        "source_instance_id": settings.INTEGRATION_SOURCE_INSTANCE_ID,
        "scope_id": settings.INTEGRATION_SCOPE_ID,
        "dataset_epoch": settings.INTEGRATION_DATASET_EPOCH,
        "sync_supported": True,
        "default_page_size": settings.INTEGRATION_DEFAULT_PAGE_SIZE,
        "max_page_size": settings.INTEGRATION_MAX_PAGE_SIZE,
        "max_batch_ids": settings.INTEGRATION_MAX_BATCH_IDS,
        "change_retention_days": settings.INTEGRATION_CHANGE_RETENTION_DAYS,
        "page_cursor_ttl_hours": settings.INTEGRATION_PAGE_CURSOR_TTL_HOURS,
        "rate_limit_requests_per_minute": settings.INTEGRATION_RATE_LIMIT_PER_MINUTE,
    }


# ── токены ──────────────────────────────────────────────────────


def issue_token(client: IntegrationClient) -> tuple[str, int]:
    expires_in = settings.INTEGRATION_TOKEN_TTL_SECONDS
    now = datetime.now(UTC)
    payload = {
        "sub": client.client_id,
        "scope": client.scope_id,
        "kind": "integration",
        "iat": now,
        "exp": now + timedelta(seconds=expires_in),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM), expires_in


def decode_token(token: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError as err:
        raise IntegrationApiError(
            status=401,
            code="TOKEN_EXPIRED",
            title="Срок действия токена истёк",
            detail="Получите новый токен по client_credentials.",
        ) from err
    except jwt.InvalidTokenError as err:
        raise IntegrationApiError(
            status=401,
            code="INVALID_TOKEN",
            title="Некорректный токен",
            detail="Заголовок Authorization должен содержать действующий Bearer-токен.",
        ) from err
    if payload.get("kind") != "integration":
        raise IntegrationApiError(
            status=401,
            code="INVALID_TOKEN",
            title="Некорректный токен",
            detail="Токен кабинета не подходит для интеграции.",
        )
    return payload


async def authenticate_client(
    session: AsyncSession, client_id: str, client_secret: str
) -> IntegrationClient:
    client = await session.get(IntegrationClient, client_id)
    if client is None or not client.is_active or not verify_password(client_secret, client.secret_hash):
        raise IntegrationApiError(
            status=401,
            code="INVALID_CLIENT",
            title="Неверные учётные данные интеграции",
            detail="Проверьте client_id и client_secret или запросите новые.",
        )
    client.last_used_at = datetime.now(UTC)
    await session.commit()
    return client


async def resolve_client(session: AsyncSession, token: str) -> IntegrationClient:
    payload = decode_token(token)
    client = await session.get(IntegrationClient, payload.get("sub"))
    if client is None or not client.is_active:
        raise IntegrationApiError(
            status=401,
            code="INVALID_CLIENT",
            title="Доступ интеграции отключён",
            detail="Учётная запись интеграции неактивна.",
        )
    return client


# ── курсоры ─────────────────────────────────────────────────────


def _sign(body: bytes) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), body, hashlib.sha256).hexdigest()[:32]


def encode_cursor(*, txid: str, position: int) -> str:
    payload = {
        "v": CURSOR_VERSION,
        "k": "delta",
        "e": settings.INTEGRATION_DATASET_EPOCH,
        "s": settings.INTEGRATION_SCOPE_ID,
        "t": txid,
        "i": position,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
    body = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    return f"{body}.{_sign(body.encode())}"


def encode_page_cursor(*, snapshot_id: uuid.UUID | str, position: int) -> str:
    payload = {
        "v": CURSOR_VERSION,
        "k": "page",
        "e": settings.INTEGRATION_DATASET_EPOCH,
        "s": settings.INTEGRATION_SCOPE_ID,
        "sn": str(snapshot_id),
        "p": position,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
    body = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    return f"{body}.{_sign(body.encode())}"


def decode_cursor(cursor: str) -> dict[str, Any]:
    try:
        body, signature = cursor.rsplit(".", 1)
    except (ValueError, TypeError) as err:
        raise _bad_cursor() from err

    if not hmac.compare_digest(_sign(body.encode()), signature):
        raise _bad_cursor()

    try:
        raw = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))
    except (ValueError, TypeError) as err:
        raise _bad_cursor() from err

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as err:
        raise _bad_cursor() from err

    if payload.get("v") != CURSOR_VERSION:
        raise _bad_cursor()

    if payload.get("e") != settings.INTEGRATION_DATASET_EPOCH:
        raise IntegrationApiError(
            status=410,
            code="DATASET_RESET",
            title="Эпоха данных изменилась",
            detail="Набор данных пересобран; начните сверку заново.",
        )

    if payload.get("s") != settings.INTEGRATION_SCOPE_ID:
        raise IntegrationApiError(
            status=403,
            code="SCOPE_MISMATCH",
            title="Курсор выдан для другой области доступа",
            detail="Продолжить чтение этим курсором нельзя.",
        )

    payload.setdefault("k", "delta")
    return payload


def _bad_cursor() -> IntegrationApiError:
    return IntegrationApiError(
        status=400,
        code="CURSOR_INVALID",
        title="Курсор повреждён",
        detail="Передайте курсор, полученный от сервера, без изменений.",
    )


def start_position() -> dict[str, Any]:
    return {"t": "0", "i": 0}


# ── выдача ──────────────────────────────────────────────────────


def _record(row: Any) -> dict[str, Any]:
    if row.operation == "remove":
        return {
            "operation": "remove",
            "external_id": row.client_id,
            "revision": str(row.revision),
            "client": None,
            "reason": row.reason,
            "validation_issues": [],
        }
    return {
        "operation": "upsert",
        "external_id": row.client_id,
        "revision": str(row.revision),
        "client": {
            "full_name": row.full_name,
            "inn": row.inn,
            "case_numbers": [row.case_number] if row.case_number else [],
        },
        "validation_issues": _validation_issues(row.full_name, row.inn, row.case_number),
    }


def _validation_issues(full_name: str | None, inn: str | None, case_number: str | None) -> list[str]:
    issues: list[str] = []
    if not full_name or not full_name.strip():
        issues.append("NAME_INCOMPLETE")
    if inn is None or not inn.strip():
        issues.append("INN_MISSING")
    elif not _inn_is_valid(inn):
        issues.append("INN_INVALID")
    if case_number is not None and not _case_number_is_valid(case_number):
        issues.append("CASE_NUMBER_INVALID")
    return issues


def _inn_is_valid(inn: str) -> bool:
    if not inn.isdigit():
        return False
    if len(inn) == 12:
        weights_11 = (7, 2, 4, 10, 3, 5, 9, 4, 6, 8)
        weights_12 = (3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8)
        check_11 = sum(int(d) * w for d, w in zip(inn, weights_11, strict=False)) % 11 % 10
        check_12 = sum(int(d) * w for d, w in zip(inn, weights_12, strict=False)) % 11 % 10
        return inn[10] == str(check_11) and inn[11] == str(check_12)
    if len(inn) == 10:
        weights = (2, 4, 10, 3, 5, 9, 4, 6, 8)
        check = sum(int(d) * w for d, w in zip(inn, weights, strict=False)) % 11 % 10
        return inn[9] == str(check)
    return False


def _case_number_is_valid(case_number: str) -> bool:
    value = case_number.strip().upper()
    if "-" not in value or "/" not in value:
        return False
    return any(ch.isdigit() for ch in value)


async def read_delta(
    session: AsyncSession,
    *,
    cursor: dict[str, Any] | None,
    limit: int,
) -> tuple[list[dict[str, Any]], bool, dict[str, Any], datetime]:
    position = cursor or start_position()

    oldest = (await session.execute(text(OLDEST_SQL))).first()
    # Сравниваем только номер транзакции: курсор ровно на границе самой
    # старой записи (эпоха снимка) валиден, а всё, что раньше, — провал.
    if oldest is not None and int(position["t"]) < int(oldest.txid):
        raise IntegrationApiError(
            status=410,
            code="CURSOR_EXPIRED",
            title="Срок действия курсора истёк",
            detail="Нужна повторная первоначальная сверка.",
        )

    rows = (
        await session.execute(
            text(DELTA_SQL),
            {
                "cursor_txid": str(position["t"]),
                "cursor_position": int(position["i"]),
                "limit": limit + 1,
            },
        )
    ).all()

    has_more = len(rows) > limit
    page = rows[:limit]

    if page:
        last = page[-1]
        next_position = {"t": last.txid, "i": last.position}
    else:
        next_position = position

    return [_record(row) for row in page], has_more, next_position, datetime.now(UTC)


SNAPSHOT_ITEMS_SQL = """
INSERT INTO client_snapshot_items (
    snapshot_id, position, client_id, revision, full_name, inn, case_number
)
SELECT
    :snapshot_id,
    row_number() OVER (ORDER BY c.id),
    c.id,
    c.revision,
    c.full_name,
    c.inn,
    c.case_number
FROM clients c
JOIN partners p ON p.id = c.partner_id
WHERE p.status = 'active'
  AND p.deleted_at IS NULL
  AND c.deleted_at IS NULL
"""

SNAPSHOT_PAGE_SQL = """
SELECT position, client_id::text AS client_id, revision,
       full_name, inn, case_number
FROM client_snapshot_items
WHERE snapshot_id = :snapshot_id AND position > :position
ORDER BY position
LIMIT :limit
"""


async def create_snapshot(session: AsyncSession, created_by: str) -> ClientSnapshot:
    """Собирает короткую копию клиентов и запоминает границу дельты.

    Граница ``xmin`` берётся до копирования: всё, что зафиксировано раньше неё,
    видно копии, поэтому дельту можно начинать ровно с неё и ничего не потерять.
    """
    now = datetime.now(UTC)
    xmin = (
        await session.execute(text("SELECT pg_snapshot_xmin(pg_current_snapshot())::text"))
    ).scalar_one()

    snapshot = ClientSnapshot(
        id=uuid.uuid4(),
        created_by=created_by,
        created_at=now,
        expires_at=now + timedelta(days=settings.INTEGRATION_SNAPSHOT_TTL_DAYS),
        total_items=0,
        checkpoint_txid=xmin,
        checkpoint_position=0,
    )
    session.add(snapshot)
    await session.flush()

    result = await session.execute(
        text(SNAPSHOT_ITEMS_SQL), {"snapshot_id": str(snapshot.id)}
    )
    snapshot.total_items = result.rowcount or 0

    await session.execute(
        text("DELETE FROM client_snapshots WHERE expires_at < :now"), {"now": now.replace(tzinfo=None)}
    )
    await session.commit()
    return snapshot


async def read_snapshot_page(
    session: AsyncSession, *, snapshot_id: str, position: int, limit: int
) -> tuple[ClientSnapshot, list[dict[str, Any]], bool, int]:
    snapshot = await session.get(ClientSnapshot, uuid.UUID(snapshot_id))
    if snapshot is None or snapshot.expires_at <= datetime.now(UTC):
        raise IntegrationApiError(
            status=410,
            code="SNAPSHOT_EXPIRED",
            title="Срок действия снимка истёк",
            detail="Начните первоначальную сверку заново.",
        )

    rows = (
        await session.execute(
            text(SNAPSHOT_PAGE_SQL),
            {"snapshot_id": snapshot_id, "position": position, "limit": limit + 1},
        )
    ).all()

    has_more = len(rows) > limit
    page = rows[:limit]
    items = [
        {
            "operation": "upsert",
            "external_id": row.client_id,
            "revision": str(row.revision),
            "client": {
                "full_name": row.full_name,
                "inn": row.inn,
                "case_numbers": [row.case_number] if row.case_number else [],
            },
            "validation_issues": _validation_issues(
                row.full_name, row.inn, row.case_number
            ),
        }
        for row in page
    ]
    last_position = page[-1].position if page else position
    return snapshot, items, has_more, last_position


async def batch_get(session: AsyncSession, external_ids: list[str]) -> list[dict[str, Any]]:
    rows = {
        row.client_id: row
        for row in (
            await session.execute(text(BATCH_SQL), {"ids": external_ids})
        ).all()
    }

    results: list[dict[str, Any]] = []
    for external_id in external_ids:
        row = rows.get(external_id)
        if row is None:
            results.append({"external_id": external_id, "status": "not_found"})
            continue
        if row.deleted_at is not None:
            results.append({"external_id": external_id, "status": "deleted"})
            continue
        results.append(
            {
                "external_id": external_id,
                "status": "found",
                "revision": str(row.revision),
                "client": {
                    "full_name": row.full_name,
                    "inn": row.inn,
                    "case_numbers": [row.case_number] if row.case_number else [],
                },
                "validation_issues": _validation_issues(
                    row.full_name, row.inn, row.case_number
                ),
            }
        )
    return results
