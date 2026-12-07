"""API интеграции: машинные учётки и область доступа клиентов

Появляется таблица integration_clients (client_id, хеш секрета, scope_id).
Триггер на clients учитывает область доступа: клиент партнёра вне области
(не active или партнёр удалён) событий не создаёт. Новый триггер на partners
переводит клиентов в область и из неё: remove(out_of_scope) при блокировке,
upsert при возврате.

SQL зафиксирован здесь, а не импортируется из приложения: миграция должна
воспроизводиться и после правок кода.

Revision ID: c9f1a4b7e3d2
Revises: c4a7e2b91f30
Create Date: 2026-12-07 23:05:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c9f1a4b7e3d2"
down_revision: str | None = "c4a7e2b91f30"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CAPTURE_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION client_changes_capture() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    partner_in_scope boolean;
    next_revision bigint;
BEGIN
    SELECT (p.status = 'active' AND p.deleted_at IS NULL)
      INTO partner_in_scope
      FROM partners p
     WHERE p.id = NEW.partner_id;

    IF partner_in_scope IS NULL THEN
        partner_in_scope := false;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF partner_in_scope THEN
            NEW.revision := 1;
            INSERT INTO client_changes (
                client_id, partner_id, revision, operation,
                full_name, inn, case_number, reason
            )
            VALUES (
                NEW.id, NEW.partner_id, 1, 'upsert',
                NEW.full_name, NEW.inn, NEW.case_number, NULL
            );
        ELSE
            NEW.revision := 0;
        END IF;
        RETURN NEW;
    END IF;

    -- Версию намеренно двигает триггер смены области доступа: событие пишет он.
    IF NEW.revision IS DISTINCT FROM OLD.revision THEN
        RETURN NEW;
    END IF;

    IF NOT partner_in_scope THEN
        NEW.revision := OLD.revision;
        RETURN NEW;
    END IF;

    IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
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

SCOPE_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION partner_scope_capture() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    was_in_scope boolean;
    now_in_scope boolean;
BEGIN
    was_in_scope := OLD.status = 'active' AND OLD.deleted_at IS NULL;
    now_in_scope := NEW.status = 'active' AND NEW.deleted_at IS NULL;

    IF was_in_scope = now_in_scope THEN
        RETURN NEW;
    END IF;

    UPDATE clients
       SET revision = revision + 1
     WHERE partner_id = NEW.id
       AND deleted_at IS NULL;

    IF now_in_scope THEN
        INSERT INTO client_changes (
            client_id, partner_id, revision, operation,
            full_name, inn, case_number, reason
        )
        SELECT id, partner_id, revision, 'upsert', full_name, inn, case_number, NULL
          FROM clients
         WHERE partner_id = NEW.id AND deleted_at IS NULL;
    ELSE
        INSERT INTO client_changes (
            client_id, partner_id, revision, operation,
            full_name, inn, case_number, reason
        )
        SELECT id, partner_id, revision, 'remove', NULL, NULL, NULL, 'out_of_scope'
          FROM clients
         WHERE partner_id = NEW.id AND deleted_at IS NULL;
    END IF;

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

DROP TRIGGER IF EXISTS trg_partners_scope_change ON partners;
CREATE TRIGGER trg_partners_scope_change
    AFTER UPDATE ON partners
    FOR EACH ROW
    EXECUTE FUNCTION partner_scope_capture();

DROP TRIGGER IF EXISTS trg_client_changes_immutable ON client_changes;
CREATE TRIGGER trg_client_changes_immutable
    BEFORE UPDATE ON client_changes
    FOR EACH ROW
    EXECUTE FUNCTION client_changes_immutable();
"""

CAPTURE_FUNCTION_SQL_V1 = """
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

TRIGGER_SQL_V1 = """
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
    op.create_table(
        "integration_clients",
        sa.Column("client_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("secret_hash", sa.String(length=128), nullable=False),
        sa.Column(
            "scope_id",
            sa.String(length=64),
            server_default=sa.text("'uriteh-clients-v1'"),
            nullable=False,
        ),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("client_id"),
    )
    op.create_index("ix_integration_clients_active", "integration_clients", ["is_active"])

    op.execute(CAPTURE_FUNCTION_SQL)
    op.execute(SCOPE_FUNCTION_SQL)
    op.execute(IMMUTABLE_FUNCTION_SQL)
    op.execute(TRIGGER_SQL)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_partners_scope_change ON partners")
    op.execute("DROP FUNCTION IF EXISTS partner_scope_capture()")
    op.execute(CAPTURE_FUNCTION_SQL_V1)
    op.execute(TRIGGER_SQL_V1)
    op.drop_index("ix_integration_clients_active", table_name="integration_clients")
    op.drop_table("integration_clients")
