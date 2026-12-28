"""Unit-тесты фильтра «Кто готовит в суд»: без базы, по собранному SQL."""

import pytest
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from app.models.client import Client
from app.services.client_service import _apply_client_filters


def _where_sql(**filters: str) -> str:
    stmt = _apply_client_filters(select(Client), **filters)
    if stmt.whereclause is None:
        return ""
    return str(stmt.whereclause.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


@pytest.mark.parametrize("mode", ["uritech", "partner"])
def test_preparation_filter_matches_mode_and_only_before_court(mode: str):
    sql = _where_sql(document_preparation_mode=mode)

    assert f"clients.document_preparation_mode = '{mode}'" in sql
    assert "clients.type = 'before_court'" in sql


def test_no_preparation_filter_leaves_both_conditions_out():
    sql = _where_sql()

    assert "clients.document_preparation_mode" not in sql
    assert "clients.type" not in sql


def test_preparation_filter_combines_with_status_and_category():
    sql = _where_sql(
        document_preparation_mode="uritech",
        status="documents_formation",
        category="active",
    )

    assert "clients.document_preparation_mode = 'uritech'" in sql
    assert "clients.type = 'before_court'" in sql
    assert "clients.status = 'documents_formation'" in sql
    assert "clients.status NOT IN" in sql
