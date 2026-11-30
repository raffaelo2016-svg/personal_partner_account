"""merge personalization and client verification

Revision ID: c1ddf130319b
Revises: e7b1c4d9a236, a9c4e2f7b1d3
Create Date: 2026-12-01 00:52:39.303905

"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "c1ddf130319b"
down_revision: str | None = ("e7b1c4d9a236", "a9c4e2f7b1d3")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
