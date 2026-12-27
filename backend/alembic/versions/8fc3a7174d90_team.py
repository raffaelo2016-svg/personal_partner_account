"""Private staff directory, conversations and push outbox."""

import sqlalchemy as sa

from alembic import op

revision = "8fc3a7174d90"
down_revision = "c72e3d17a922"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "team_topics",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("aliases", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_table(
        "team_departments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("lead", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["lead"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_table(
        "team_devices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint", sa.String(length=1800), nullable=False),
        sa.Column("keys", sa.JSON(), nullable=False),
        sa.Column("preview", sa.Boolean(), nullable=False),
        sa.Column("silent", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("endpoint"),
    )
    op.create_index(op.f("ix_team_devices_user_id"), "team_devices", ["user_id"], unique=False)
    op.create_table(
        "team_favourites",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("colleague", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["colleague"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("user_id", "colleague"),
    )
    op.create_table(
        "team_threads",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("pair", sa.String(length=73), nullable=True),
        sa.Column("title", sa.String(length=80), nullable=True),
        sa.Column("owner", sa.Uuid(), nullable=True),
        sa.Column("review", sa.Boolean(), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("pair"),
    )
    op.create_table(
        "team_members",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("thread", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("start", sa.Integer(), nullable=False),
        sa.Column("end", sa.Integer(), nullable=True),
        sa.Column("seen", sa.Integer(), nullable=False),
        sa.Column("muted", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["thread"],
            ["team_threads.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("thread", "user_id", "start"),
    )
    op.create_index(op.f("ix_team_members_thread"), "team_members", ["thread"], unique=False)
    op.create_index(op.f("ix_team_members_user_id"), "team_members", ["user_id"], unique=False)
    op.create_table(
        "team_posts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("thread", sa.Uuid(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("author", sa.Uuid(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.String(length=4000), nullable=False),
        sa.Column("system", sa.Boolean(), nullable=False),
        sa.Column("sent", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["author"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["thread"],
            ["team_threads.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("thread", "author", "request_id"),
        sa.UniqueConstraint("thread", "seq"),
    )
    op.create_table(
        "team_staff",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("department", sa.Uuid(), nullable=True),
        sa.Column("manager", sa.Uuid(), nullable=True),
        sa.Column("head", sa.Boolean(), nullable=True),
        sa.Column("topics", sa.JSON(), nullable=False),
        sa.Column("extension", sa.String(length=12), nullable=True),
        sa.Column("presence", sa.String(length=12), nullable=False),
        sa.Column("manage_team", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["department"],
            ["team_departments.id"],
        ),
        sa.ForeignKeyConstraint(
            ["manager"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("user_id"),
        sa.UniqueConstraint("head"),
    )
    op.create_index(op.f("ix_team_staff_department"), "team_staff", ["department"], unique=False)
    op.create_index(op.f("ix_team_staff_manager"), "team_staff", ["manager"], unique=False)
    op.create_table(
        "team_attachments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("post", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("mime", sa.String(length=100), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["post"],
            ["team_posts.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_team_attachments_post"), "team_attachments", ["post"], unique=False)
    op.create_table(
        "team_deliveries",
        sa.Column("post", sa.Uuid(), nullable=False),
        sa.Column("device", sa.Uuid(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("due", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["device"], ["team_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["post"],
            ["team_posts.id"],
        ),
        sa.PrimaryKeyConstraint("post", "device"),
    )
    op.create_index(op.f("ix_team_deliveries_due"), "team_deliveries", ["due"], unique=False)


def downgrade():
    op.drop_index(op.f("ix_team_deliveries_due"), table_name="team_deliveries")
    op.drop_table("team_deliveries")
    op.drop_index(op.f("ix_team_attachments_post"), table_name="team_attachments")
    op.drop_table("team_attachments")
    op.drop_index(op.f("ix_team_staff_manager"), table_name="team_staff")
    op.drop_index(op.f("ix_team_staff_department"), table_name="team_staff")
    op.drop_table("team_staff")
    op.drop_table("team_posts")
    op.drop_index(op.f("ix_team_members_user_id"), table_name="team_members")
    op.drop_index(op.f("ix_team_members_thread"), table_name="team_members")
    op.drop_table("team_members")
    op.drop_table("team_threads")
    op.drop_table("team_favourites")
    op.drop_index(op.f("ix_team_devices_user_id"), table_name="team_devices")
    op.drop_table("team_devices")
    op.drop_table("team_departments")
    op.drop_table("team_topics")
