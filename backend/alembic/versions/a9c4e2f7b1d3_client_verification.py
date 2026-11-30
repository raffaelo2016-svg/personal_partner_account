"""Ручная проверка клиентов: отдельная таблица и флаг доступа.

Revision ID: a9c4e2f7b1d3
Revises: b3d7f1c9a2e4
Create Date: 2026-11-30 17:30:00.000000

Проверка хранится отдельно от ``clients``, чтобы отметка не меняла
``clients.updated_at`` и не искажала отчёт «без движения». Доступ к
проверке выдаётся отдельным флагом администратора.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a9c4e2f7b1d3"
down_revision: str | None = "b3d7f1c9a2e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "can_verify_clients",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.create_table(
        "client_verifications",
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("checked_at", sa.DateTime(), nullable=False),
        sa.Column("checked_by", sa.Uuid(), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["checked_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("client_id"),
    )
    op.create_index(
        "ix_client_verifications_checked_at",
        "client_verifications",
        ["checked_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_client_verifications_checked_at", table_name="client_verifications")
    op.drop_table("client_verifications")
    op.drop_column("users", "can_verify_clients")
