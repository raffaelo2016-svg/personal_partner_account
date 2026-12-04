"""Личные отметки прочтения служебных чатов.

Revision ID: b7c1e2f3a4d5
Revises: d4a1c7e92f31
Create Date: 2026-12-04 12:10:00.000000

Нужна для цифровых счётчиков в «Рабочих вопросах»: у каждого администратора
свой момент прочтения комнаты, поэтому счётчик не сбрасывается, когда чат
открыл кто-то другой. Счётчик считается по сообщениям партнёра после
``last_read_at``.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b7c1e2f3a4d5"
down_revision: str | None = "d4a1c7e92f31"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "chat_room_read_states",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("room_id", sa.Uuid(), nullable=False),
        sa.Column("last_read_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["room_id"], ["chat_rooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "room_id", name="uq_chat_room_read_states_user_room"),
    )
    op.create_index("ix_chat_room_read_states_user_id", "chat_room_read_states", ["user_id"])
    op.create_index("ix_chat_room_read_states_room_id", "chat_room_read_states", ["room_id"])


def downgrade() -> None:
    op.drop_index("ix_chat_room_read_states_room_id", table_name="chat_room_read_states")
    op.drop_index("ix_chat_room_read_states_user_id", table_name="chat_room_read_states")
    op.drop_table("chat_room_read_states")
