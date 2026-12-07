"""Журнал изменений клиента: правила записи и порядок выдачи.

Проверки идут на настоящем PostgreSQL: триггер и подтверждённая граница
(``pg_snapshot_xmin``) — серверные механизмы, на sqlite их не проверить.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import DBAPIError

from app.config import settings
from app.services.client_change_journal import install

CONFIRMED_ORDER_SQL = """
SELECT client_id, revision, operation, full_name, inn, case_number, reason
FROM client_changes
WHERE txid < pg_snapshot_xmin(pg_current_snapshot())
ORDER BY txid, id
"""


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
    yield engine
    engine.dispose()


def _seed(
    connection,
    *,
    full_name="Иванов Иван Иванович",
    inn="990000000041",
    case_number=None,
    partner_status="active",
):
    user_id, partner_id, client_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    now = datetime.now(UTC).replace(tzinfo=None)
    connection.execute(
        text(
            "INSERT INTO users (id, email, hashed_password, role, is_active, "
            "is_legacy_shared, can_verify_clients, created_at, updated_at) "
            "VALUES (:id, :email, 'x', 'partner', true, false, false, :now, :now)"
        ),
        {"id": user_id, "email": f"{user_id}@example.test", "now": now},
    )
    connection.execute(
        text(
            "INSERT INTO partners (id, user_id, company_name, director_name, inn, phone, "
            "court_fee_per_client, payment_term_days, status, partner_type, "
            "bitrix_sync_status, bitrix_collab_status, free_client_limit, "
            "created_at, updated_at) "
            "VALUES (:id, :user_id, 'ООО Тест', 'Тестов Тест', '3100009570', '+79000000000', "
            "1500000, 10, :partner_status, 'legal', 'not_scheduled', 'not_linked', 10, :now, :now)"
        ),
        {"id": partner_id, "user_id": user_id, "now": now, "partner_status": partner_status},
    )
    connection.execute(
        text(
            "INSERT INTO clients (id, partner_id, type, status, full_name, inn, case_number, "
            "document_preparation_mode, document_generation_data, bitrix_sync_status, "
            "created_at, updated_at) "
            "VALUES (:id, :partner_id, 'in_court', 'documents_collection', :full_name, :inn, "
            ":case_number, 'uritech', '{}', 'not_scheduled', :now, :now)"
        ),
        {
            "id": client_id,
            "partner_id": partner_id,
            "full_name": full_name,
            "inn": inn,
            "case_number": case_number,
            "now": now,
        },
    )
    return partner_id, client_id


def _events(engine: Engine) -> list[dict]:
    with engine.begin() as connection:
        rows = connection.execute(text(CONFIRMED_ORDER_SQL)).mappings().all()
    return [dict(row) for row in rows]


def _revision(engine: Engine, client_id: uuid.UUID) -> int:
    with engine.begin() as connection:
        return connection.execute(
            text("SELECT revision FROM clients WHERE id = :id"), {"id": client_id}
        ).scalar_one()


def test_new_client_opens_the_journal(db: Engine) -> None:
    with db.begin() as connection:
        _, client_id = _seed(connection)

    events = _events(db)
    assert len(events) == 1
    assert events[0]["client_id"] == client_id
    assert events[0]["operation"] == "upsert"
    assert events[0]["revision"] == 1
    assert events[0]["full_name"] == "Иванов Иван Иванович"
    assert events[0]["inn"] == "990000000041"
    assert events[0]["case_number"] is None
    assert _revision(db, client_id) == 1


def test_non_business_change_creates_no_event(db: Engine) -> None:
    with db.begin() as connection:
        _, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text(
                "UPDATE clients SET status = 'sent_to_court', bitrix_sync_status = 'pending', "
                "updated_at = now() WHERE id = :id"
            ),
            {"id": client_id},
        )

    assert len(_events(db)) == 1
    assert _revision(db, client_id) == 1


@pytest.mark.parametrize(
    ("column", "value"),
    [
        ("full_name", "Петров Пётр Петрович"),
        ("inn", "990000000058"),
        ("case_number", "А40-900001/2026"),
    ],
)
def test_business_field_change_creates_next_version(db: Engine, column: str, value: str) -> None:
    with db.begin() as connection:
        _, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text(f"UPDATE clients SET {column} = :value, updated_at = now() WHERE id = :id"),
            {"value": value, "id": client_id},
        )

    events = _events(db)
    assert len(events) == 2
    assert events[1]["revision"] == 2
    assert events[1]["operation"] == "upsert"
    assert events[1][column] == value
    assert _revision(db, client_id) == 2


def test_soft_delete_creates_remove_event(db: Engine) -> None:
    with db.begin() as connection:
        _, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET deleted_at = now() WHERE id = :id"), {"id": client_id}
        )

    events = _events(db)
    assert len(events) == 2
    assert events[1]["operation"] == "remove"
    assert events[1]["reason"] == "deleted"
    assert events[1]["revision"] == 2
    assert events[1]["full_name"] is None


def test_edits_after_delete_are_ignored(db: Engine) -> None:
    with db.begin() as connection:
        _, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET deleted_at = now() WHERE id = :id"), {"id": client_id}
        )
    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET full_name = 'Скрытый Скрыт Скрытович' WHERE id = :id"),
            {"id": client_id},
        )

    events = _events(db)
    assert len(events) == 2
    assert _revision(db, client_id) == 2


def test_rollback_leaves_no_event(db: Engine) -> None:
    with db.begin() as connection:
        _seed(connection)

    rolled_back = db.connect()
    transaction = rolled_back.begin()
    rolled_back.execute(
        text("UPDATE clients SET full_name = 'Откат Откатович'")
    )
    transaction.rollback()
    rolled_back.close()

    events = _events(db)
    assert len(events) == 1
    assert events[0]["full_name"] == "Иванов Иван Иванович"


def test_journal_is_append_only(db: Engine) -> None:
    with db.begin() as connection:
        _seed(connection)

    with pytest.raises(DBAPIError, match="append-only"):
        with db.begin() as connection:
            connection.execute(text("UPDATE client_changes SET full_name = 'подмена'"))


def test_late_transaction_is_not_left_behind_the_cursor(db: Engine) -> None:
    """Транзакция с меньшим id фиксируется позже — событие всё равно придёт.

    Пока она открыта, подтверждённая граница держит выдачу: клиент, вставленный
    позже и уже зафиксированный, не уезжает вперёд, иначе поздно закрывшаяся
    транзакция оказалась бы за курсором навсегда.
    """
    slow = db.connect()
    slow_transaction = slow.begin()
    _, slow_client = _seed(slow, full_name="Медленный Клиент Тестович")

    with db.begin() as connection:
        _, fast_client = _seed(connection, full_name="Быстрый Клиент Тестович")

    # Пока медленная транзакция открыта, подтверждённых событий нет:
    # её номер держит границу выдачи, хотя быстрый клиент уже зафиксирован.
    assert _events(db) == []

    slow_transaction.commit()
    slow.close()

    events = _events(db)
    assert [event["client_id"] for event in events] == [slow_client, fast_client]


def test_prune_removes_events_older_than_retention(db: Engine, monkeypatch) -> None:
    from app.tasks import integration_journal

    with db.begin() as connection:
        _seed(connection)

    with db.begin() as connection:
        connection.execute(text("ALTER TABLE client_changes DISABLE TRIGGER trg_client_changes_immutable"))
        connection.execute(
            text("UPDATE client_changes SET created_at = now() - interval '91 days'")
        )
        connection.execute(text("ALTER TABLE client_changes ENABLE TRIGGER trg_client_changes_immutable"))

    monkeypatch.setattr(
        integration_journal, "create_engine", lambda url, **kwargs: create_engine(_test_sync_url())
    )
    result = integration_journal.prune_integration_journal.run()

    assert result["changes"] == 1
    assert _events(db) == []
