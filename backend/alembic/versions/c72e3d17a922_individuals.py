"""Invitation-only B2C workspaces. No changes to existing partner records."""

import sqlalchemy as sa

from alembic import op

revision = "c72e3d17a922"
down_revision = "f2b8d4c6e901"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "individuals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("client_id", sa.Uuid(), sa.ForeignKey("clients.id"), unique=True),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("name", sa.String(250), nullable=False),
        sa.Column("email", sa.String(254), unique=True, nullable=False),
        sa.Column("origin", sa.String(150), nullable=False),
        sa.Column("case_number", sa.String(100)),
        sa.Column("state", sa.String(20), nullable=False),
        sa.Column("stage", sa.String(100), nullable=False),
        sa.Column("price", sa.Integer()),
        sa.Column("months", sa.Integer()),
        sa.Column("paid", sa.Integer(), nullable=False),
        sa.Column("first_due", sa.Date()),
        sa.Column("agreement", sa.String(100)),
        sa.Column("signed_on", sa.Date()),
        sa.Column("submitted_name", sa.String(250)),
        sa.Column("phone", sa.String(32)),
        sa.Column("password_hash", sa.String(255)),
        sa.Column("invitation", sa.String(64), unique=True),
        sa.Column("invite_until", sa.DateTime()),
        sa.Column("session", sa.String(64), unique=True),
        sa.Column("session_until", sa.DateTime()),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "individual_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("person_id", sa.Uuid(), sa.ForeignKey("individuals.id"), index=True, nullable=False),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("file_key", sa.String(255)),
        sa.Column("request_id", sa.Uuid()),
        sa.Column("due", sa.Date()),
        sa.Column("nonce", sa.Uuid(), unique=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )


def downgrade():
    op.drop_table("individual_events")
    op.drop_table("individuals")
