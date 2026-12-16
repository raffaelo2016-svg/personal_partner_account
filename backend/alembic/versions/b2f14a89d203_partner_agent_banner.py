"""Remember the banner choice and prevent duplicate campaign emails."""

import sqlalchemy as sa

from alembic import op

revision = "b2f14a89d203"
down_revision = "d1e7f3a9c204"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("partners", sa.Column("agent_banner_hidden", sa.Boolean(), nullable=False, server_default=sa.false()))

    op.create_table(
        "agent_campaign_deliveries",
        sa.Column("address_hash", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False, unique=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("agent_campaign_deliveries")
    op.drop_column("partners", "agent_banner_hidden")
