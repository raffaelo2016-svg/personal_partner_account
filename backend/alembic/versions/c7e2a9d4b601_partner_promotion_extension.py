"""Allow extending the court fee promotion for a specific partner.

Revision ID: c7e2a9d4b601
Revises: b1a75e4029ac
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c7e2a9d4b601"
down_revision: str | None = "b1a75e4029ac"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "partners",
        sa.Column("promotion_extended_until", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("partners", "promotion_extended_until")
