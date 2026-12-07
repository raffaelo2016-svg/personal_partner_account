"""Смена области доступа: партнёра блокируют и возвращают.

Клиенты действующего партнёра попадают в выдачу, клиенты заблокированного —
нет. Поэтому блокировка обязана дать явное событие ``out_of_scope``, а возврат —
``upsert``: иначе потребитель не узнает, что набор изменился.
"""

from __future__ import annotations

import pytest
from sqlalchemy import Engine, create_engine, text

from app.config import settings
from app.services.client_change_journal import install
from tests.db.test_client_changes import _events, _revision, _seed

CONFIRMED = "txid < pg_snapshot_xmin(pg_current_snapshot())"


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


def _seed_inactive_partner(engine: Engine, status: str = "pending"):
    with engine.begin() as connection:
        return _seed(connection, partner_status=status)


def test_client_of_inactive_partner_has_no_events(db: Engine) -> None:
    _, client_id = _seed_inactive_partner(db, status="pending")

    assert _events(db) == []
    assert _revision(db, client_id) == 0


def test_blocked_partner_removes_clients_from_scope(db: Engine) -> None:
    with db.begin() as connection:
        partner_id, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text("UPDATE partners SET status = 'blocked' WHERE id = :id"),
            {"id": partner_id},
        )

    events = _events(db)
    assert [event["operation"] for event in events] == ["upsert", "remove"]
    assert events[1]["reason"] == "out_of_scope"
    assert events[1]["revision"] == 2
    assert _revision(db, client_id) == 2


def test_activation_returns_clients_to_scope(db: Engine) -> None:
    partner_id, client_id = _seed_inactive_partner(db, status="blocked")

    with db.begin() as connection:
        connection.execute(
            text("UPDATE partners SET status = 'active' WHERE id = :id"),
            {"id": partner_id},
        )

    events = _events(db)
    assert len(events) == 1
    assert events[0]["operation"] == "upsert"
    assert events[0]["revision"] == 1
    assert _revision(db, client_id) == 1


def test_edits_of_out_of_scope_client_are_silent(db: Engine) -> None:
    partner_id, client_id = _seed_inactive_partner(db, status="blocked")

    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET full_name = 'Тихий Тихий Тихиевич' WHERE id = :id"),
            {"id": client_id},
        )

    assert _events(db) == []
    assert _revision(db, client_id) == 0


def test_delete_of_out_of_scope_client_is_silent(db: Engine) -> None:
    partner_id, client_id = _seed_inactive_partner(db, status="blocked")

    with db.begin() as connection:
        connection.execute(
            text("UPDATE clients SET deleted_at = now() WHERE id = :id"), {"id": client_id}
        )

    assert _events(db) == []


def test_partner_soft_delete_removes_clients_from_scope(db: Engine) -> None:
    with db.begin() as connection:
        partner_id, client_id = _seed(connection)

    with db.begin() as connection:
        connection.execute(
            text("UPDATE partners SET deleted_at = now() WHERE id = :id"), {"id": partner_id}
        )

    events = _events(db)
    assert events[-1]["operation"] == "remove"
    assert events[-1]["reason"] == "out_of_scope"
