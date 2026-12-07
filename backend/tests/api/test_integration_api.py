"""HTTP-контракт интеграции: токен, возможности, выдача и точечное чтение."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import Engine, create_engine, text

from app.config import settings
from app.core.security import hash_password
from app.services import integration_api_service as service
from app.services.client_change_journal import install


def _cursor_now(db: Engine) -> str:
    """Курсор «на сейчас»: дельта начнётся с изменений после этой точки."""
    with db.begin() as connection:
        xmin = connection.execute(
            text("SELECT pg_snapshot_xmin(pg_current_snapshot())::text")
        ).scalar_one()
    return service.encode_cursor(txid=xmin, position=0)


def _test_sync_url() -> str:
    url = settings.DATABASE_URL.rstrip("/")
    if not url.endswith("_test"):
        url = url.replace("/partner_cabinet", "/partner_cabinet_test")
    return url.replace("+asyncpg", "+psycopg2")


@pytest.fixture()
def db(setup_db: None) -> Engine:
    engine = create_engine(_test_sync_url(), future=True)
    with engine.begin() as connection:
        install(connection)
        connection.execute(
            text(
                "INSERT INTO integration_clients "
                "(client_id, name, secret_hash, scope_id, is_active, created_at, updated_at) "
                "VALUES ('test-client', 'Тестовая интеграция', :hash, "
                "'uriteh-clients-v1', true, now(), now())"
            ),
            {"hash": hash_password("test-secret")},
        )
    yield engine
    engine.dispose()


async def _token(client: AsyncClient) -> str:
    response = await client.post(
        "/api/integration/v1/oauth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": "test-client",
            "client_secret": "test-secret",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def _add_client(
    engine: Engine,
    *,
    full_name: str = "Иванов Иван Иванович",
    inn: str | None = "990000000041",
    case_number: str | None = None,
    partner_status: str = "active",
) -> uuid.UUID:
    user_id, partner_id, client_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (id, email, hashed_password, role, is_active, "
                "is_legacy_shared, can_verify_clients, created_at, updated_at) "
                "VALUES (:id, :email, 'x', 'partner', true, false, false, now(), now())"
            ),
            {"id": user_id, "email": f"{user_id}@example.test"},
        )
        connection.execute(
            text(
                "INSERT INTO partners (id, user_id, company_name, director_name, inn, phone, "
                "court_fee_per_client, payment_term_days, status, partner_type, "
                "bitrix_sync_status, bitrix_collab_status, free_client_limit, "
                "created_at, updated_at) "
                "VALUES (:id, :user_id, 'ООО Тест', 'Тестов Тест', '3100009570', "
                "'+79000000000', 1500000, 10, :status, 'legal', 'not_scheduled', "
                "'not_linked', 10, now(), now())"
            ),
            {"id": partner_id, "user_id": user_id, "status": partner_status},
        )
        connection.execute(
            text(
                "INSERT INTO clients (id, partner_id, type, status, full_name, inn, case_number, "
                "document_preparation_mode, document_generation_data, bitrix_sync_status, "
                "created_at, updated_at) "
                "VALUES (:id, :partner_id, 'in_court', 'documents_collection', :full_name, :inn, "
                ":case_number, 'uritech', '{}', 'not_scheduled', now(), now())"
            ),
            {
                "id": client_id,
                "partner_id": partner_id,
                "full_name": full_name,
                "inn": inn,
                "case_number": case_number,
            },
        )
    return client_id


async def test_token_grants_access(client: AsyncClient, db: Engine) -> None:
    token = await _token(client)

    response = await client.get(
        "/api/integration/v1/capabilities",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["api_version"] == "1"
    assert body["scope_id"] == "uriteh-clients-v1"
    assert body["default_page_size"] == 500
    assert body["change_retention_days"] == 90


async def test_wrong_secret_is_problem_json(client: AsyncClient, db: Engine) -> None:
    response = await client.post(
        "/api/integration/v1/oauth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": "test-client",
            "client_secret": "wrong",
        },
    )

    assert response.status_code == 401
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["code"] == "INVALID_CLIENT"
    assert body["status"] == 401
    assert body["request_id"]


async def test_request_without_token_is_rejected(client: AsyncClient, db: Engine) -> None:
    response = await client.get("/api/integration/v1/capabilities")

    assert response.status_code == 401
    assert response.json()["code"] == "NOT_AUTHENTICATED"


async def test_snapshot_walks_all_clients_and_then_delta(
    client: AsyncClient, db: Engine
) -> None:
    first = _add_client(db, full_name="Первый Клиент Тестович")
    second = _add_client(db, full_name="Второй Клиент Тестович")
    third = _add_client(db, full_name="Третий Клиент Тестович")
    token = await _token(client)
    headers = {"Authorization": f"Bearer {token}"}

    page = await client.get(
        "/api/integration/v1/clients/sync", params={"limit": 2}, headers=headers
    )
    assert page.status_code == 200, page.text
    body = page.json()
    assert body["mode"] == "snapshot"
    assert body["has_more"] is True
    assert body["checkpoint_cursor"] is None
    assert len(body["items"]) == 2

    # Между страницами клиента правят: он обязан приехать в дельте.
    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET inn = '990000000058' WHERE id = :id"), {"id": first}
        )

    rest = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": body["next_cursor"], "limit": 2},
        headers=headers,
    )
    rest_body = rest.json()
    assert rest_body["has_more"] is False
    assert rest_body["next_cursor"] is None
    assert len(rest_body["items"]) == 1

    seen = {item["external_id"] for item in body["items"] + rest_body["items"]}
    assert seen == {str(first), str(second), str(third)}

    delta = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": rest_body["checkpoint_cursor"], "limit": 100},
        headers=headers,
    )
    delta_body = delta.json()
    assert delta_body["mode"] == "delta"
    assert [item["external_id"] for item in delta_body["items"]] == [str(first)]
    assert delta_body["items"][0]["revision"] == "2"


async def test_expired_snapshot_is_reported(client: AsyncClient, db: Engine) -> None:
    _add_client(db, full_name="Первый Клиент Тестович")
    _add_client(db, full_name="Второй Клиент Тестович")
    token = await _token(client)
    headers = {"Authorization": f"Bearer {token}"}

    page = await client.get(
        "/api/integration/v1/clients/sync", params={"limit": 1}, headers=headers
    )
    next_cursor = page.json()["next_cursor"]
    assert next_cursor

    with db.begin() as connection:
        connection.execute(text("UPDATE client_snapshots SET expires_at = now() - interval '1 day'"))

    expired = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": next_cursor},
        headers=headers,
    )

    assert expired.status_code == 410
    assert expired.json()["code"] == "SNAPSHOT_EXPIRED"


async def test_delta_delivers_new_client_once(client: AsyncClient, db: Engine) -> None:
    start = _cursor_now(db)
    client_id = _add_client(db, case_number="А40-900001/2026")
    token = await _token(client)

    response = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": start, "limit": 100},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mode"] == "delta"
    assert body["has_more"] is False
    assert body["next_cursor"] is None
    assert body["checkpoint_cursor"]

    item = body["items"][0]
    assert item["operation"] == "upsert"
    assert item["external_id"] == str(client_id)
    assert item["revision"] == "1"
    assert item["client"]["case_numbers"] == ["А40-900001/2026"]
    assert item["validation_issues"] == []

    again = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": body["checkpoint_cursor"], "limit": 100},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert again.status_code == 200
    assert again.json()["items"] == []


async def test_delta_reports_data_problems(client: AsyncClient, db: Engine) -> None:
    start = _cursor_now(db)
    _add_client(db, inn="990000000099")
    token = await _token(client)

    response = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": start},
        headers={"Authorization": f"Bearer {token}"},
    )

    item = response.json()["items"][0]
    assert "INN_INVALID" in item["validation_issues"]


async def test_batch_get_reports_each_status(client: AsyncClient, db: Engine) -> None:
    found_id = _add_client(db)
    deleted_id = _add_client(db, full_name="Удалённый Клиент Тестович")
    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET deleted_at = now() WHERE id = :id"), {"id": deleted_id}
        )
    token = await _token(client)

    response = await client.post(
        "/api/integration/v1/clients/batch-get",
        json={"external_ids": [str(found_id), str(deleted_id), str(uuid.uuid4())]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    statuses = {row["status"] for row in response.json()["items"]}
    assert statuses == {"found", "deleted", "not_found"}


async def test_client_of_blocked_partner_is_not_returned(
    client: AsyncClient, db: Engine
) -> None:
    client_id = _add_client(db, partner_status="blocked")
    token = await _token(client)

    response = await client.post(
        "/api/integration/v1/clients/batch-get",
        json={"external_ids": [str(client_id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.json()["items"][0]["status"] == "not_found"


async def test_tampered_cursor_is_rejected(client: AsyncClient, db: Engine) -> None:
    token = await _token(client)
    start = _cursor_now(db)
    cursor = start[:-1] + ("0" if start[-1] != "0" else "1")

    response = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": cursor},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 400
    assert response.json()["code"] == "CURSOR_INVALID"


async def test_cursor_before_retention_is_expired(client: AsyncClient, db: Engine) -> None:
    start = _cursor_now(db)
    _add_client(db, full_name="Первый Клиент Тестович")
    _add_client(db, full_name="Второй Клиент Тестович")
    token = await _token(client)
    headers = {"Authorization": f"Bearer {token}"}

    first = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": start, "limit": 100},
        headers=headers,
    )
    assert len(first.json()["items"]) == 2

    # Уборка по сроку удалила самое старое событие: старый курсор больше
    # не указывает на непрерывное начало журнала.
    with db.begin() as connection:
        connection.execute(
            text(
                "DELETE FROM client_changes WHERE id = "
                "(SELECT min(id) FROM client_changes)"
            )
        )

    expired = await client.get(
        "/api/integration/v1/clients/sync",
        params={"cursor": start, "limit": 100},
        headers=headers,
    )

    assert expired.status_code == 410
    assert expired.json()["code"] == "CURSOR_EXPIRED"
