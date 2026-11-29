"""Скрипт миграции не должен терять запись журнала при завершении.

Журнал пишется фоновой задачей. Если процесс завершится сразу после коммита,
asyncio.run закроет цикл и запись `shared_account_disabled` не сохранится.
Регрессия: запись должна оказаться в audit_logs к моменту выхода из скрипта.
"""

import argparse
import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.audit_log import AuditLog
from app.models.user import User
from app.scripts import migrate_shared_account as script
from tests.conftest import TEST_DATABASE_URL


def _session_factory():
    """Изолированный движок без пула.

    Скрипт в проде запускается через asyncio.run, а тест — несколькими такими
    циклами. NullPool отдаёт соединение в том цикле, который его создал:
    иначе пул возвращает соединение из уже закрытого цикла и тест зависает.
    """
    engine = create_async_engine(TEST_DATABASE_URL, poolclass=NullPool)
    return async_sessionmaker(engine, expire_on_commit=False)


async def _seed(session_factory) -> None:
    async with session_factory() as session:
        session.add_all(
            [
                User(
                    email="actor@test.local",
                    hashed_password="x",
                    role="super_admin",
                    is_active=True,
                ),
                User(
                    email="shared@test.local",
                    hashed_password="x",
                    role="admin",
                    is_active=True,
                ),
            ]
        )
        await session.commit()


async def _check(session_factory) -> None:
    async with session_factory() as session:
        shared = (await session.execute(select(User).where(User.email == "shared@test.local"))).scalar_one()
        assert shared.is_active is False
        assert shared.is_legacy_shared is True

        rows = (
            (await session.execute(select(AuditLog).where(AuditLog.action == "shared_account_disabled")))
            .scalars()
            .all()
        )
        assert [row.target_label for row in rows] == ["shared@test.local"]


def test_shared_account_disable_keeps_audit_record(monkeypatch):
    session_factory = _session_factory()

    asyncio.run(_seed(session_factory))

    monkeypatch.setattr(script, "async_session", session_factory)
    # Журнал пишется через app.database.async_session — уводим и его на
    # изолированный движок, чтобы основной пул не прилипал к чужому циклу.
    monkeypatch.setattr("app.database.async_session", session_factory)

    args = argparse.Namespace(
        email="shared@test.local",
        invite=[],
        invite_file=None,
        role="admin",
        ttl=72,
        dry_run=False,
    )

    # Как в проде: один asyncio.run на весь проход.
    assert asyncio.run(script._run(args)) == 0

    # После выхода из цикла запись журнала должна быть в базе.
    asyncio.run(_check(session_factory))
