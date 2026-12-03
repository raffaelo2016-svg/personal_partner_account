"""Цитата в сообщениях чата и обсуждения задачи.

Revision ID: d4a1c7e92f31
Revises: b5d1e8c4a7f2
Create Date: 2026-12-03 15:00:00.000000

Ответ на фрагмент живёт только в кабинете: в Битрикс24 цитата не уходит и
оттуда не приходит. Поэтому это отдельные поля, а не разметка внутри ``text``.
Автор и текст фрагмента — снимок на момент отправки: ``reply_to_id`` может
стать NULL (оригинал удалён физически), а цитата останется читаемой.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d4a1c7e92f31"
down_revision: str | None = "b5d1e8c4a7f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _add_reply_columns(table: str) -> None:
    op.add_column(table, sa.Column("reply_to_id", sa.Uuid(), nullable=True))
    op.add_column(table, sa.Column("reply_author_name", sa.String(length=255), nullable=True))
    op.add_column(table, sa.Column("reply_snippet", sa.Text(), nullable=True))
    op.add_column(table, sa.Column("reply_selection_start", sa.Integer(), nullable=True))
    op.add_column(table, sa.Column("reply_selection_end", sa.Integer(), nullable=True))
    op.create_foreign_key(
        f"fk_{table}_reply_to_id",
        table,
        table,
        ["reply_to_id"],
        ["id"],
        ondelete="SET NULL",
    )


def _drop_reply_columns(table: str) -> None:
    op.drop_constraint(f"fk_{table}_reply_to_id", table, type_="foreignkey")
    op.drop_column(table, "reply_selection_end")
    op.drop_column(table, "reply_selection_start")
    op.drop_column(table, "reply_snippet")
    op.drop_column(table, "reply_author_name")
    op.drop_column(table, "reply_to_id")


def upgrade() -> None:
    _add_reply_columns("chat_messages")
    op.add_column("chat_messages", sa.Column("reply_attachment_filename", sa.String(length=255), nullable=True))
    _add_reply_columns("task_messages")


def downgrade() -> None:
    _drop_reply_columns("task_messages")
    op.drop_column("chat_messages", "reply_attachment_filename")
    _drop_reply_columns("chat_messages")
