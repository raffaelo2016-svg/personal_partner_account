"""Per-employee client chat cursors and private push outbox."""

import sqlalchemy as sa

from alembic import op

revision = "b1a75e4029ac"
down_revision = "8fc3a7174d90"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "individual_reads",
        sa.Column("person_id", sa.Uuid(), sa.ForeignKey("individuals.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("seen_at", sa.DateTime(), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
    )
    op.create_table(
        "individual_deliveries",
        sa.Column("event_id", sa.Uuid(), sa.ForeignKey("individual_events.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("device", sa.Uuid(), sa.ForeignKey("team_devices.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("due", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_individual_deliveries_due", "individual_deliveries", ["due"])


def downgrade():
    op.drop_table("individual_deliveries")
    op.drop_table("individual_reads")
