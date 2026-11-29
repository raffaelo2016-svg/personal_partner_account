"""Скрипт миграции не должен терять запись журнала при завершении.

Журнал пишется фоновой задачей. Если процесс завершится сразу после коммита,
asyncio.run закроет цикл и запись `shared_account_disabled` не сохранится.
Регрессия: запись должна оказаться в audit_logs к моменту выхода из скрипта.
"""

import argparse
import asyncio

from sqlalchemy import select

from app.models.audit_log import AuditLog
from app.models.user import User
from app.scripts import migrate_shared_account as script
from tests.conftest import async_session_test


def _seed() -> None:
    async def _run() -> None:
        async with async_session_test() as session:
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

    asyncio.run(_run())


async def _check() -> None:
    async with async_session_test() as session:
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
    _seed()
    monkeypatch.setattr(script, "async_session", async_session_test)

    args = argparse.Namespace(
        email="shared@test.local",
        invite=[],
        invite_file=None,
        role="admin",
        ttl=72,
        dry_run=False,
    )

    # Так же, как в проде: отдельный asyncio.run на весь проход.
    assert asyncio.run(script._run(args)) == 0

    # После выхода из цикла запись журнала должна быть в базе.
    asyncio.run(_check())
