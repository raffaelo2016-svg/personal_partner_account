"""Internal directory and conversations. Never joined to partner chat tables."""

import uuid
from datetime import datetime

from sqlalchemy import JSON, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin
from app.models.types import UTCDateTime


class Department(Base):
    __tablename__ = "team_departments"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    lead: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class Topic(Base):
    __tablename__ = "team_topics"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    aliases: Mapped[list] = mapped_column(JSON, default=list)


class Staff(Base):
    __tablename__ = "team_staff"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    department: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("team_departments.id"), index=True)
    manager: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    # Only the company head has a non-null, unique slot.
    head: Mapped[bool | None] = mapped_column(unique=True)
    topics: Mapped[list] = mapped_column(JSON, default=list)
    extension: Mapped[str | None] = mapped_column(String(12))
    presence: Mapped[str] = mapped_column(String(12), default="normal")
    manage_team: Mapped[bool] = mapped_column(default=False)


class Favourite(Base):
    __tablename__ = "team_favourites"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    colleague: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)


class Thread(Base, TimestampMixin):
    __tablename__ = "team_threads"
    info: Mapped[dict | None] = mapped_column(JSON)
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    pair: Mapped[str | None] = mapped_column(String(73), unique=True)
    title: Mapped[str | None] = mapped_column(String(80))
    owner: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    review: Mapped[bool] = mapped_column(default=False)
    archived: Mapped[bool] = mapped_column(default=False)
    seq: Mapped[int] = mapped_column(default=0)


class Member(Base):
    __tablename__ = "team_members"
    prefs: Mapped[dict | None] = mapped_column(JSON)
    mute_until: Mapped[datetime | None] = mapped_column(UTCDateTime)
    delivered: Mapped[int | None]
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    thread: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_threads.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # Start inclusive, end exclusive. Rejoining gets a new row and a new start.
    start: Mapped[int]
    end: Mapped[int | None]
    seen: Mapped[int] = mapped_column(default=0)
    muted: Mapped[bool] = mapped_column(default=False)
    __table_args__ = (UniqueConstraint("thread", "user_id", "start"),)


class Post(Base):
    __tablename__ = "team_posts"
    details: Mapped[dict | None] = mapped_column(JSON)
    pinned: Mapped[bool | None]
    deleted: Mapped[bool | None]
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    thread: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_threads.id"))
    seq: Mapped[int]
    author: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[uuid.UUID] = mapped_column(default=uuid.uuid4)
    reply_to: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("team_posts.id", ondelete="SET NULL"))
    body: Mapped[str] = mapped_column(String(4000))
    system: Mapped[bool] = mapped_column(default=False)
    sent: Mapped[datetime] = mapped_column(UTCDateTime)
    __table_args__ = (UniqueConstraint("thread", "seq"), UniqueConstraint("thread", "author", "request_id"))


class Attachment(Base):
    __tablename__ = "team_attachments"
    source: Mapped[uuid.UUID | None]
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    post: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_posts.id"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    mime: Mapped[str] = mapped_column(String(100))
    size: Mapped[int]


class Device(Base):
    __tablename__ = "team_devices"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1800), unique=True)
    keys: Mapped[dict] = mapped_column(JSON)
    preview: Mapped[bool] = mapped_column(default=False)
    silent: Mapped[bool] = mapped_column(default=False)


class Delivery(Base):
    __tablename__ = "team_deliveries"
    post: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_posts.id"), primary_key=True)
    device: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_devices.id", ondelete="CASCADE"), primary_key=True)
    attempts: Mapped[int] = mapped_column(default=0)
    due: Mapped[datetime] = mapped_column(UTCDateTime, index=True)


class PostState(Base):
    __tablename__ = "team_post_states"
    post: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_posts.id"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    hidden: Mapped[bool | None]
    received: Mapped[datetime | None] = mapped_column(UTCDateTime)
    opened: Mapped[datetime | None] = mapped_column(UTCDateTime)
