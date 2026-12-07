"""Журнал изменений клиентов: SQL триггеров и установка на схему.

Триггер висит на ``clients`` и пишет событие в ``client_changes`` в той же
транзакции. Поэтому откат изменения клиента откатывает и событие, а успешная
правка не может «потеряться» из-за ошибки публикации.

Правила записи:

* ``INSERT`` клиента действующего партнёра — событие ``upsert`` с версией 1;
* изменение ``full_name``, ``inn`` или ``case_number`` — ``upsert`` с версией
  ``OLD.revision + 1`` и копией новых значений;
* ``deleted_at`` из ``NULL`` в значение — ``remove`` с причиной ``deleted``;
* восстановление удалённого клиента — ``upsert`` с новой версией;
* клиент уже удалён — событий больше нет, версия не двигается;
* клиент партнёра вне области доступа (не ``active`` или партнёр удалён) —
  событий нет, версия сохраняется;
* любое другое изменение (статус, «проверен», синхронизация с Битриксом) —
  событие не создаётся, версия сохраняется.

Второй триггер висит на ``partners`` и переводит клиентов в область доступа и
из неё: при блокировке партнёра клиенты получают ``remove`` с причиной
``out_of_scope``, при возврате — ``upsert``. Он же двигает версию клиентов
(``revision = revision + 1``); первый триггер видит намеренную смену версии и
не пишет второе событие.

Строки журнала неизменяемы: ``UPDATE`` запрещён триггером, ``DELETE`` нужен
только уборке по сроку хранения (90 дней).
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection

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

DROP_SQL = """
DROP TRIGGER IF EXISTS trg_clients_log_change ON clients;
DROP TRIGGER IF EXISTS trg_partners_scope_change ON partners;
DROP TRIGGER IF EXISTS trg_client_changes_immutable ON client_changes;
DROP FUNCTION IF EXISTS client_changes_capture();
DROP FUNCTION IF EXISTS partner_scope_capture();
DROP FUNCTION IF EXISTS client_changes_immutable();
"""


def install(connection: Connection) -> None:
    """Ставит триггеры на схему (используется миграцией и проверками)."""
    connection.execute(text(CAPTURE_FUNCTION_SQL))
    connection.execute(text(SCOPE_FUNCTION_SQL))
    connection.execute(text(IMMUTABLE_FUNCTION_SQL))
    connection.execute(text(TRIGGER_SQL))


def uninstall(connection: Connection) -> None:
    connection.execute(text(DROP_SQL))
