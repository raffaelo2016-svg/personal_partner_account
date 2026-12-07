"""HTTP-контракт интеграции «ЛКП → Юритех Дело».

Четыре адреса под ``/api/integration/v1``: токен по client_credentials,
возможности, выдача клиентов и точечное чтение. Всё, кроме токена, требует
Bearer-токен интеграции — сессия сотрудника кабинета здесь не действует.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Header, Query, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.integration_errors import IntegrationApiError
from app.database import get_db
from app.models.integration_client import IntegrationClient
from app.services import integration_api_service as service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/integration/v1", tags=["integration"])

DbSession = Annotated[AsyncSession, Depends(get_db)]


_redis: Redis | None = None


def _redis_client() -> Redis:
    global _redis
    if _redis is None:
        _redis = Redis.from_url(settings.REDIS_URL, decode_responses=True)
    return _redis


async def _rate_limit(redis_client: Redis, client_id: str) -> None:
    """Не больше N обращений в минуту на учётку (счётчик в Redis)."""
    key = f"integration:rl:{client_id}:{datetime.now(UTC).strftime('%Y%m%d%H%M')}"
    try:
        used = await redis_client.incr(key)
        if used == 1:
            await redis_client.expire(key, 60)
    except Exception:  # noqa: BLE001 — Redis недоступен: не блокируем обмен
        logger.warning("integration_rate_limit_unavailable")
        return

    if used > settings.INTEGRATION_RATE_LIMIT_PER_MINUTE:
        raise IntegrationApiError(
            status=429,
            code="RATE_LIMITED",
            title="Превышен лимит обращений",
            detail="Повторите запрос после Retry-After.",
            headers={"Retry-After": "60"},
        )


async def require_integration(
    request: Request,
    session: DbSession,
    authorization: Annotated[str | None, Header()] = None,
) -> IntegrationClient:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise IntegrationApiError(
            status=401,
            code="NOT_AUTHENTICATED",
            title="Нет действующей авторизации",
            detail="Передайте заголовок Authorization: Bearer <token>.",
        )
    client = await service.resolve_client(session, authorization.split(" ", 1)[1].strip())
    await _rate_limit(_redis_client(), client.client_id)
    return client


IntegrationAuth = Annotated[IntegrationClient, Depends(require_integration)]


@router.post("/oauth/token")
async def issue_token(session: DbSession, request: Request) -> JSONResponse:
    form = await request.form()
    grant_type = str(form.get("grant_type", ""))
    client_id = str(form.get("client_id", ""))
    client_secret = str(form.get("client_secret", ""))

    if grant_type != "client_credentials":
        raise IntegrationApiError(
            status=400,
            code="UNSUPPORTED_GRANT",
            title="Неподдерживаемый тип авторизации",
            detail="Используйте grant_type=client_credentials.",
        )
    if not client_id or not client_secret:
        raise IntegrationApiError(
            status=400,
            code="INVALID_REQUEST",
            title="Не хватает учётных данных",
            detail="Нужны client_id и client_secret.",
        )

    client = await service.authenticate_client(session, client_id, client_secret)
    token, expires_in = service.issue_token(client)
    return JSONResponse(
        {"access_token": token, "token_type": "Bearer", "expires_in": expires_in},
        headers={"Cache-Control": "no-store"},
    )


@router.get("/capabilities")
async def capabilities(client: IntegrationAuth) -> JSONResponse:
    return JSONResponse(service.capabilities(), headers={"Cache-Control": "private, no-store"})


def _envelope(
    *,
    client: IntegrationClient,
    mode: str,
    as_of,
    items: list[dict],
    has_more: bool,
    next_cursor: str | None,
    checkpoint_cursor: str | None,
) -> dict:
    return {
        "api_version": settings.INTEGRATION_API_VERSION,
        "source_instance_id": settings.INTEGRATION_SOURCE_INSTANCE_ID,
        "scope_id": client.scope_id,
        "dataset_epoch": settings.INTEGRATION_DATASET_EPOCH,
        "mode": mode,
        "as_of": as_of.isoformat().replace("+00:00", "Z"),
        "items": items,
        "has_more": has_more,
        "next_cursor": next_cursor,
        "checkpoint_cursor": checkpoint_cursor,
    }


async def _snapshot_page(
    session: AsyncSession,
    client: IntegrationClient,
    *,
    snapshot_id: str,
    position: int,
    page_size: int,
) -> JSONResponse:
    snapshot, items, has_more, last_position = await service.read_snapshot_page(
        session, snapshot_id=snapshot_id, position=position, limit=page_size
    )
    if has_more:
        next_cursor = service.encode_page_cursor(
            snapshot_id=snapshot.id, position=last_position
        )
        checkpoint_cursor = None
    else:
        next_cursor = None
        checkpoint_cursor = service.encode_cursor(
            txid=snapshot.checkpoint_txid, position=snapshot.checkpoint_position
        )
    body = _envelope(
        client=client,
        mode="snapshot",
        as_of=snapshot.created_at,
        items=items,
        has_more=has_more,
        next_cursor=next_cursor,
        checkpoint_cursor=checkpoint_cursor,
    )
    return JSONResponse(body, headers={"Cache-Control": "private, no-store"})


@router.get("/clients/sync")
async def sync(
    session: DbSession,
    client: IntegrationAuth,
    cursor: Annotated[str | None, Query()] = None,
    limit: Annotated[int | None, Query()] = None,
) -> JSONResponse:
    page_size = min(
        limit or settings.INTEGRATION_DEFAULT_PAGE_SIZE, settings.INTEGRATION_MAX_PAGE_SIZE
    )
    if page_size < 1:
        raise IntegrationApiError(
            status=400,
            code="INVALID_LIMIT",
            title="Некорректный размер страницы",
            detail="limit должен быть положительным числом.",
        )

    if cursor is None:
        snapshot = await service.create_snapshot(session, client.client_id)
        return await _snapshot_page(
            session, client, snapshot_id=str(snapshot.id), position=0, page_size=page_size
        )

    position = service.decode_cursor(cursor)

    if position["k"] == "page":
        return await _snapshot_page(
            session,
            client,
            snapshot_id=position["sn"],
            position=int(position["p"]),
            page_size=page_size,
        )

    items, has_more, next_position, as_of = await service.read_delta(
        session, cursor=position, limit=page_size
    )

    body = _envelope(
        client=client,
        mode="delta",
        as_of=as_of,
        items=items,
        has_more=has_more,
        next_cursor=(
            service.encode_cursor(txid=next_position["t"], position=next_position["i"])
            if has_more
            else None
        ),
        checkpoint_cursor=(
            None
            if has_more
            else service.encode_cursor(txid=next_position["t"], position=next_position["i"])
        ),
    )
    return JSONResponse(body, headers={"Cache-Control": "private, no-store"})


@router.post("/clients/batch-get")
async def batch_get(
    session: DbSession,
    client: IntegrationAuth,
    payload: Annotated[dict, Body()],
) -> JSONResponse:
    ids = payload.get("external_ids")
    if not isinstance(ids, list) or not ids:
        raise IntegrationApiError(
            status=400,
            code="INVALID_REQUEST",
            title="Нужен список external_ids",
            detail="Передайте непустой массив идентификаторов.",
        )
    unique = list(dict.fromkeys(str(value) for value in ids))
    if len(unique) > settings.INTEGRATION_MAX_BATCH_IDS:
        raise IntegrationApiError(
            status=400,
            code="BATCH_TOO_LARGE",
            title="Слишком много идентификаторов",
            detail=f"За один запрос допускается до {settings.INTEGRATION_MAX_BATCH_IDS}.",
        )

    results = await service.batch_get(session, unique)
    return JSONResponse(
        {"items": results}, headers={"Cache-Control": "private, no-store"}
    )
