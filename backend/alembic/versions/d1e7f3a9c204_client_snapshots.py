"""первичный снимок клиентов для интеграции с «Юритех Дело»

Короткая копия клиентов на момент начала обхода: client_snapshots хранит
границу дельты и срок жизни (7 суток), client_snapshot_items — сами строки,
чтобы отдавать страницы без открытой транзакции и без повторного обхода базы.

Revision ID: d1e7f3a9c204
Revises: c9f1a4b7e3d2
Create Date: 2026-12-07 23:50:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d1e7f3a9c204"
down_revision: str | None = "c9f1a4b7e3d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


class XID8(sa.types.UserDefinedType):
    """Тип xid8: полный номер транзакции PostgreSQL (13+)."""

    cache_ok = True

    def get_col_spec(self, **kw: object) -> str:
        return "xid8"


def upgrade() -> None:
    op.create_table(
        "client_snapshots",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_by", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("total_items", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column("checkpoint_txid", XID8(), nullable=False),
        sa.Column(
            "checkpoint_position",
            sa.BigInteger(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_snapshots_expires", "client_snapshots", ["expires_at"])

    op.create_table(
        "client_snapshot_items",
        sa.Column("snapshot_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.BigInteger(), nullable=False),
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("full_name", sa.String(length=255), nullable=True),
        sa.Column("inn", sa.String(length=12), nullable=True),
        sa.Column("case_number", sa.String(length=50), nullable=True),
        sa.ForeignKeyConstraint(
            ["snapshot_id"], ["client_snapshots.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("snapshot_id", "position"),
    )


def downgrade() -> None:
    op.drop_table("client_snapshot_items")
    op.drop_index("ix_client_snapshots_expires", table_name="client_snapshots")
    op.drop_table("client_snapshots")
