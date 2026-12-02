"""Бизнес-статусы клиента: 9 -> 17 статусов.

Revision ID: b5d1e8c4a7f2
Revises: c1ddf130319b
Create Date: 2026-12-02 12:00:00.000000

Только перенос данных, схема не меняется: ``clients.status`` и
``client_status_logs.from_status/to_status`` — это строки на 50 символов,
а комментарий к смене статуса уже есть в ``ClientStatusLog.comment``.

Маппинг старых кодов (docs/STATUSES_17.md):
``documents_decision`` -> ``case_number_assigned``, ``restructuring`` ->
``plan_execution``, ``realization`` -> ``auction``. Остальные коды живут как
жили, ``waiting_hearing`` не трогаем — изменилась только подпись.

Downgrade возвращает старые коды; для новых статусов без прямого аналога
берём ближайший по смыслу этап. Порядок запросов важен: сначала уводим коды,
которые сами являются целями обратного маппинга, потом всё остальное, иначе
``auction`` -> ``realization`` съест строки, только что ставшие ``auction``.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b5d1e8c4a7f2"
down_revision: str | None = "c1ddf130319b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Старый код -> новый код: применяем к текущему статусу клиента и к истории.
UPGRADE_STATUS_MAP: dict[str, str] = {
    "documents_decision": "case_number_assigned",
    "restructuring": "plan_execution",
    "realization": "auction",
}

# Новый код -> старый код. Ключи не пересекаются, порядок в словаре не важен,
# но в downgrade мы всё равно выполняем их двумя группами (см. docstring).
DOWNGRADE_DIRECT_MAP: dict[str, str] = {
    "case_number_assigned": "documents_decision",
    "plan_execution": "restructuring",
    "auction": "realization",
}

DOWNGRADE_NEW_ONLY_MAP: dict[str, str] = {
    # Суд вернул или оставил заявление без движения — раньше это был единый
    # статус «Документы приняты / не приняты».
    "left_without_motion": "documents_decision",
    "application_returned": "documents_decision",
    # Заседание так или иначе ждём — сводим к «Ожиданию заседания».
    "hearing_postponed": "waiting_hearing",
    "local_settlement": "waiting_hearing",
    "proceedings_terminated": "waiting_hearing",
    # Всё, что про план и реструктуризацию, — в старый статус реструктуризации.
    "creditors_plans_approved": "restructuring",
    "plan_approved_by_court": "restructuring",
    # Переход в реализацию и исключение из конкурсной массы — ближе к торгам.
    "creditors_to_realization": "auction",
    "excluded_from_mass": "auction",
}


def _update_statuses(table: str, column: str, mapping: dict[str, str]) -> None:
    """UPDATE с явным условием на каждый код: данные не теряем.

    Имена таблицы и колонки — внутренние константы, значения передаём
    параметрами запроса.
    """
    for old_code, new_code in mapping.items():
        op.execute(
            sa.text(f"UPDATE {table} SET {column} = :new_code WHERE {column} = :old_code").bindparams(
                new_code=new_code,
                old_code=old_code,
            )
        )


def upgrade() -> None:
    _update_statuses("clients", "status", UPGRADE_STATUS_MAP)
    _update_statuses("client_status_logs", "from_status", UPGRADE_STATUS_MAP)
    _update_statuses("client_status_logs", "to_status", UPGRADE_STATUS_MAP)


def downgrade() -> None:
    # Сначала коды, которые одновременно являются целями обратного маппинга.
    _update_statuses("clients", "status", DOWNGRADE_DIRECT_MAP)
    _update_statuses("client_status_logs", "from_status", DOWNGRADE_DIRECT_MAP)
    _update_statuses("client_status_logs", "to_status", DOWNGRADE_DIRECT_MAP)

    _update_statuses("clients", "status", DOWNGRADE_NEW_ONLY_MAP)
    _update_statuses("client_status_logs", "from_status", DOWNGRADE_NEW_ONLY_MAP)
    _update_statuses("client_status_logs", "to_status", DOWNGRADE_NEW_ONLY_MAP)
