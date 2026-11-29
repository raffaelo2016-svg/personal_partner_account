"""Скрипт миграции не должен терять запись журнала при завершении.

Журнал пишется фоновой задачей. Если процесс завершится сразу после коммита,
asyncio.run закроет цикл и запись `shared_account_disabled` не сохранится.
Регрессия: запись должна оказаться в audit_logs к моменту выхода из скрипта.

Скрипт запускается отдельным процессом — как в проде. Внутри тестового
процесса asyncio.run не вызывается: он обнулил бы текущий цикл событий,
и все следующие асинхронные тесты упали бы с «There is no current event
loop in thread 'MainThread'».
"""

import os
import subprocess
import sys
from pathlib import Path

from sqlalchemy import select

from app.models.audit_log import AuditLog
from app.models.user import User
from tests.conftest import async_session_test

BACKEND_ROOT = Path(__file__).resolve().parents[2]

RUN_SCRIPT = """
import sys

from app.scripts import migrate_shared_account as script

sys.argv = ["migrate_shared_account", "--email", "shared@test.local"]
raise SystemExit(script.main())
"""


async def test_shared_account_disable_keeps_audit_record():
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

    env = dict(os.environ)
    env["PYTHONPATH"] = os.pathsep.join(part for part in (str(BACKEND_ROOT), env.get("PYTHONPATH", "")) if part)

    result = subprocess.run(
        [sys.executable, "-c", RUN_SCRIPT],
        cwd=BACKEND_ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr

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
