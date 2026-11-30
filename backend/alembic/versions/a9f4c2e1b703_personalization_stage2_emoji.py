"""Персонализация, этап 2: кастомные эмодзи URITECH для чата.

Revision ID: a9f4c2e1b703
Revises: e5c1a7d93b04
Create Date: 2026-11-30 21:40:00.000000

Новая таблица ``custom_emojis``: картинка в S3 (PNG/WebP/GIF до 512 КБ),
короткий уникальный код для текста сообщения (``:code:``), активность
и порядок в каталоге. Сообщения чата не меняются — код остаётся текстом.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a9f4c2e1b703"
down_revision: str | None = "e5c1a7d93b04"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "custom_emojis",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("s3_key", sa.String(length=500), nullable=False),
        sa.Column("mime_type", sa.String(length=100), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="uq_custom_emojis_code"),
    )


def downgrade() -> None:
    op.drop_table("custom_emojis")
