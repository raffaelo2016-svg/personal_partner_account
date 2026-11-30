"""Персонализация, этап 1: профиль пользователя и персональный администратор партнёра.

Revision ID: e5c1a7d93b04
Revises: b3d7f1c9a2e4
Create Date: 2026-11-30 12:00:00.000000

* у ``users`` появляется аватар и блок «Обо мне»: должность, телефон,
  описание, часы работы, Telegram, WhatsApp;
* у ``partners`` — персональный администратор (один админ на партнёра),
  дата назначения и автор назначения. Назначает только super_admin,
  смена пишется в ``audit_logs``.

Все операции идемпотентны (IF NOT EXISTS): миграция безопасна для базы,
где часть колонок уже появилась.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e5c1a7d93b04"
down_revision: str | None = "b3d7f1c9a2e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

USER_PROFILE_COLUMNS: tuple[tuple[str, str], ...] = (
    ("avatar_key", "VARCHAR(500)"),
    ("position", "VARCHAR(120)"),
    ("phone", "VARCHAR(30)"),
    ("bio", "VARCHAR(500)"),
    ("working_hours", "VARCHAR(120)"),
    ("telegram", "VARCHAR(120)"),
    ("whatsapp", "VARCHAR(30)"),
)

MANAGER_FOREIGN_KEYS: tuple[tuple[str, str], ...] = (
    ("fk_partners_manager_user_id", "manager_user_id"),
    ("fk_partners_manager_assigned_by", "manager_assigned_by"),
)


def _add_foreign_key_sql(constraint: str, column: str) -> str:
    return f"""
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '{constraint}') THEN
        ALTER TABLE partners
            ADD CONSTRAINT {constraint}
            FOREIGN KEY ({column}) REFERENCES users (id) ON DELETE SET NULL;
    END IF;
END $$;
"""


def upgrade() -> None:
    for name, sql_type in USER_PROFILE_COLUMNS:
        op.execute(f"ALTER TABLE users ADD COLUMN IF NOT EXISTS {name} {sql_type}")

    op.execute("ALTER TABLE partners ADD COLUMN IF NOT EXISTS manager_user_id UUID")
    op.execute("ALTER TABLE partners ADD COLUMN IF NOT EXISTS manager_assigned_at TIMESTAMPTZ")
    op.execute("ALTER TABLE partners ADD COLUMN IF NOT EXISTS manager_assigned_by UUID")
    op.execute("CREATE INDEX IF NOT EXISTS ix_partners_manager_user_id ON partners (manager_user_id)")

    for constraint, column in MANAGER_FOREIGN_KEYS:
        op.execute(_add_foreign_key_sql(constraint, column))


def downgrade() -> None:
    for constraint, _column in MANAGER_FOREIGN_KEYS:
        op.execute(f"ALTER TABLE partners DROP CONSTRAINT IF EXISTS {constraint}")

    op.execute("DROP INDEX IF EXISTS ix_partners_manager_user_id")
    op.execute("ALTER TABLE partners DROP COLUMN IF EXISTS manager_assigned_by")
    op.execute("ALTER TABLE partners DROP COLUMN IF EXISTS manager_assigned_at")
    op.execute("ALTER TABLE partners DROP COLUMN IF EXISTS manager_user_id")

    for name, _sql_type in reversed(USER_PROFILE_COLUMNS):
        op.execute(f"ALTER TABLE users DROP COLUMN IF EXISTS {name}")
