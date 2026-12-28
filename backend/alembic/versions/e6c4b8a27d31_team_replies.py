"""Team messenger: replies, preferences, reactions, polls and receipts."""

import sqlalchemy as sa

from alembic import op

revision = "e6c4b8a27d31"
down_revision = "c7e2a9d4b601"
branch_labels = None
depends_on = None


columns = {
    "team_threads": {"info": sa.JSON()},
    "team_members": {"prefs": sa.JSON(), "mute_until": sa.DateTime(), "delivered": sa.Integer()},
    "team_posts": {"details": sa.JSON(), "deleted": sa.Boolean(), "pinned": sa.Boolean()},
    "team_attachments": {"source": sa.Uuid()},
}


def upgrade() -> None:
    for table, fields in columns.items():
        for name, kind in fields.items():
            op.add_column(table, sa.Column(name, kind, nullable=True))
    op.create_table(
        "team_post_states",
        sa.Column("post", sa.Uuid(), sa.ForeignKey("team_posts.id"), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("hidden", sa.Boolean()),
        sa.Column("received", sa.DateTime()),
        sa.Column("opened", sa.DateTime()),
    )
    op.add_column("team_posts", sa.Column("reply_to", sa.Uuid(), nullable=True))
    op.create_foreign_key("fk_team_posts_reply", "team_posts", "team_posts", ["reply_to"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    op.drop_table("team_post_states")
    for table, fields in columns.items():
        for name in fields:
            op.drop_column(table, name)
    op.drop_constraint("fk_team_posts_reply", "team_posts", type_="foreignkey")
    op.drop_column("team_posts", "reply_to")
