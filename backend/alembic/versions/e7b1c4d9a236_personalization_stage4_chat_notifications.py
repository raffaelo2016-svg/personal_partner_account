"""Персонализация, этап 4: адресные уведомления о сообщениях в чате.

Revision ID: e7b1c4d9a236
Revises: c8d3e5f7a901
Create Date: 2026-11-30 22:00:00.000000

У ``notifications`` появляется необязательная ссылка на комнату чата.
Одна непрочитанная строка на пару «пользователь + комната» — это и есть
маркер непрочитанного, поэтому отдельная таблица прочтений не нужна.
Каскад удаляет уведомления вместе с комнатой; старые строки остаются
с пустым ``chat_room_id``.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e7b1c4d9a236"
down_revision: str | None = "c8d3e5f7a901"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("chat_room_id", sa.Uuid(), nullable=True))
    op.create_index("ix_notifications_chat_room_id", "notifications", ["chat_room_id"])
    op.create_foreign_key(
        "notifications_chat_room_id_fkey",
        "notifications",
        "chat_rooms",
        ["chat_room_id"],
        ["id"],
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint("notifications_chat_room_id_fkey", "notifications", type_="foreignkey")
    op.drop_index("ix_notifications_chat_room_id", table_name="notifications")
    op.drop_column("notifications", "chat_room_id")
