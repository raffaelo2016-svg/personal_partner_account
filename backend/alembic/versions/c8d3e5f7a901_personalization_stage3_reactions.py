"""Персонализация, этап 3: реакции на сообщения чата.

Revision ID: c8d3e5f7a901
Revises: a9f4c2e1b703
Create Date: 2026-11-30 21:45:00.000000

Новая таблица ``chat_message_reactions``: одна реакция = одна строка
«сообщение + пользователь + эмодзи». Уникальный ключ не даёт поставить
один и тот же эмодзи дважды, каскадные внешние ключи убирают реакции
вместе с сообщением или пользователем. Сообщения и Bitrix не меняются:
реакции живут только в кабинете.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c8d3e5f7a901"
down_revision: str | None = "a9f4c2e1b703"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "chat_message_reactions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("emoji", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], ["chat_messages.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "message_id",
            "user_id",
            "emoji",
            name="uq_chat_message_reactions_message_user_emoji",
        ),
    )
    op.create_index(
        "ix_chat_message_reactions_message_id",
        "chat_message_reactions",
        ["message_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_chat_message_reactions_message_id", table_name="chat_message_reactions")
    op.drop_table("chat_message_reactions")
