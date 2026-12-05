"""Unit-тесты фильтра клиентов по этапу: без базы, по собранному SQL.

Этап в базе не хранится — он вычисляется из статуса, поэтому фильтр обязан
подставлять ровно статусы своего этапа и ничего лишнего.
"""

import pytest
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from app.core.exceptions import BadRequest
from app.models.client import Client
from app.models.enums import ClientStage
from app.services.client_service import _apply_client_filters
from app.services.status_catalog import statuses_of_stage


def _sql(*, stage: str) -> str:
    stmt = _apply_client_filters(select(Client), stage=stage)
    return str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


@pytest.mark.parametrize("stage", [item.value for item in ClientStage])
def test_stage_filter_uses_only_its_own_statuses(stage: str):
    sql = _sql(stage=stage)

    for status in statuses_of_stage(stage):
        assert status.value in sql

    for other in ClientStage:
        if other.value == stage:
            continue
        for status in statuses_of_stage(other):
            assert status.value not in sql


def test_unknown_stage_is_rejected():
    with pytest.raises(BadRequest):
        _apply_client_filters(select(Client), stage="after_court")


def test_status_and_stage_are_both_applied():
    sql = str(
        _apply_client_filters(select(Client), status="realization", stage="realization").compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )
    assert "clients.status = 'realization'" in sql
    assert "clients.status IN" in sql
