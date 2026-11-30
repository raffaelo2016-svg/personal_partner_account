from __future__ import annotations

import uuid
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.user import User


class Notification(Base, TimestampMixin):
    __tablename__ = "notifications"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    type: Mapped[str] = mapped_column(String(50))
    title: Mapped[str] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    link: Mapped[str | None] = mapped_column(String(255), default=None)

    # Персонализация, этап 4: адресное уведомление о сообщении в чате.
    # Одна непрочитанная строка на пару «пользователь + комната» служит
    # маркером непрочитанного, поэтому отдельная таблица не нужна.
    chat_room_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("chat_rooms.id", ondelete="CASCADE"),
        nullable=True,
        default=None,
        index=True,
    )

    user: Mapped[User] = relationship("User")

    def __repr__(self) -> str:
        return f"<Notification {self.type} read={self.is_read}>"
