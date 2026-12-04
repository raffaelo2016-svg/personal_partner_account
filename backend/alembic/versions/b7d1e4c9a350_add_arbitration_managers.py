"""add arbitration managers directory and client link

Revision ID: b7d1e4c9a350
Revises: d4a1c7e92f31
Create Date: 2026-12-04 15:20:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b7d1e4c9a350"
down_revision: str | None = "b7c1e2f3a4d5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "arbitration_managers",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("full_name", sa.String(length=255), nullable=False),
        sa.Column("sro", sa.String(length=255), nullable=True),
        sa.Column("phone", sa.String(length=50), nullable=True),
        sa.Column("email", sa.String(length=255), nullable=True),
        sa.Column("is_archived", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_arbitration_managers_is_archived",
        "arbitration_managers",
        ["is_archived"],
    )
    op.add_column("clients", sa.Column("arbitration_manager_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_clients_arbitration_manager_id",
        "clients",
        "arbitration_managers",
        ["arbitration_manager_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_clients_arbitration_manager_id",
        "clients",
        ["arbitration_manager_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_clients_arbitration_manager_id", table_name="clients")
    op.drop_constraint("fk_clients_arbitration_manager_id", "clients", type_="foreignkey")
    op.drop_column("clients", "arbitration_manager_id")
    op.drop_index("ix_arbitration_managers_is_archived", table_name="arbitration_managers")
    op.drop_table("arbitration_managers")
