"""журнал изменений клиентов для интеграции с «Юритех Дело»

Появляется append-only таблица client_changes и версия записи clients.revision.
Событие пишет триггер на clients: только по трём выгружаемым полям (ФИО, ИНН,
номер дела), по soft-delete и по созданию клиента. Статус, отметка «проверен»
и синхронизация с Битриксом поток не создают.

SQL зафиксирован здесь, а не импортируется из приложения: миграция должна
воспроизводиться и после правок кода.

Revision ID: c4a7e2b91f30
Revises: b7d1e4c9a350, b7c1e2f3a4d5
Create Date: 2026-12-07 21:50:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op


class XID8(sa.types.UserDefinedType):
    """Тип xid8: полный номер транзакции PostgreSQL (13+)."""

    cache_ok = True

    def get_col_spec(self, **kw: object) -> str:
        return "xid8"


revision: str = "c4a7e2b91f30"
down_revision: tuple[str, ...] | None = ("b7d1e4c9a350", "b7c1e2f3a4d5")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


CAPTURE_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION client_changes_capture() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    next_revision bigint;
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.revision := 1;
        INSERT INTO client_changes (
            client_id, partner_id, revision, operation,
            full_name, inn, case_number, reason
        )
        VALUES (
            NEW.id, NEW.partner_id, 1, 'upsert',
            NEW.full_name, NEW.inn, NEW.case_number, NULL
        );
        RETURN NEW;
    END IF;

    IF OLD.deleted_at IS NOT NULL THEN
        NEW.revision := OLD.revision;
        RETURN NEW;
    END IF;

    IF NEW.deleted_at IS NOT NULL THEN
        next_revision := OLD.revision + 1;
        NEW.revision := next_revision;
        INSERT INTO client_changes (
            client_id, partner_id, revision, operation,
            full_name, inn, case_number, reason
        )
        VALUES (
            NEW.id, NEW.partner_id, next_revision, 'remove',
            NULL, NULL, NULL, 'deleted'
        );
        RETURN NEW;
    END IF;

    IF NEW.full_name IS DISTINCT FROM OLD.full_name
       OR NEW.inn IS DISTINCT FROM OLD.inn
       OR NEW.case_number IS DISTINCT FROM OLD.case_number THEN
        next_revision := OLD.revision + 1;
        NEW.revision := next_revision;
        INSERT INTO client_changes (
            client_id, partner_id, revision, operation,
            full_name, inn, case_number, reason
        )
        VALUES (
            NEW.id, NEW.partner_id, next_revision, 'upsert',
            NEW.full_name, NEW.inn, NEW.case_number, NULL
        );
        RETURN NEW;
    END IF;

    NEW.revision := OLD.revision;
    RETURN NEW;
END;
$$;
"""

IMMUTABLE_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION client_changes_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'client_changes append-only: UPDATE запрещён';
END;
$$;
"""

TRIGGER_SQL = """
DROP TRIGGER IF EXISTS trg_clients_log_change ON clients;
CREATE TRIGGER trg_clients_log_change
    BEFORE INSERT OR UPDATE ON clients
    FOR EACH ROW
    EXECUTE FUNCTION client_changes_capture();

DROP TRIGGER IF EXISTS trg_client_changes_immutable ON client_changes;
CREATE TRIGGER trg_client_changes_immutable
    BEFORE UPDATE ON client_changes
    FOR EACH ROW
    EXECUTE FUNCTION client_changes_immutable();
"""


def upgrade() -> None:
    op.add_column(
        "clients",
        sa.Column("revision", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
    )
    # Существующие клиенты получают первую версию: 0 нарушает контракт
    # («положительная возрастающая версия»), а новая правка даст 2.
    op.execute("UPDATE clients SET revision = 1")

    op.create_table(
        "client_changes",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        sa.Column(
            "txid",
            XID8(),
            server_default=sa.text("pg_current_xact_id()"),
            nullable=False,
        ),
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("partner_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("operation", sa.String(length=10), nullable=False),
        sa.Column("full_name", sa.String(length=255), nullable=True),
        sa.Column("inn", sa.String(length=12), nullable=True),
        sa.Column("case_number", sa.String(length=50), nullable=True),
        sa.Column("reason", sa.String(length=20), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "operation IN ('upsert', 'remove')",
            name="ck_client_changes_operation",
        ),
        sa.CheckConstraint(
            "(operation = 'remove') = (reason IS NOT NULL)",
            name="ck_client_changes_reason",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_client_changes_order",
        "client_changes",
        ["txid", "id"],
    )
    op.create_index(
        "ix_client_changes_client_revision",
        "client_changes",
        ["client_id", "revision"],
        unique=True,
    )

    op.execute(CAPTURE_FUNCTION_SQL)
    op.execute(IMMUTABLE_FUNCTION_SQL)
    op.execute(TRIGGER_SQL)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_clients_log_change ON clients")
    op.execute("DROP TRIGGER IF EXISTS trg_client_changes_immutable ON client_changes")
    op.execute("DROP FUNCTION IF EXISTS client_changes_capture()")
    op.execute("DROP FUNCTION IF EXISTS client_changes_immutable()")
    op.drop_index("ix_client_changes_client_revision", table_name="client_changes")
    op.drop_index("ix_client_changes_order", table_name="client_changes")
    op.drop_table("client_changes")
    op.drop_column("clients", "revision")
