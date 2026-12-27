"""B2C access is separate from partner authentication and partner settlements."""

import uuid
from datetime import date, datetime

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin
from app.models.types import UTCDateTime


class Individual(Base, TimestampMixin):
    __tablename__ = "individuals"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    client_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("clients.id"), unique=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(12))
    name: Mapped[str] = mapped_column(String(250))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    origin: Mapped[str] = mapped_column(String(150))
    case_number: Mapped[str | None] = mapped_column(String(100))
    state: Mapped[str] = mapped_column(String(20), default="invited")
    stage: Mapped[str] = mapped_column(String(100))
    price: Mapped[int | None]
    months: Mapped[int | None]
    paid: Mapped[int] = mapped_column(default=0)
    first_due: Mapped[date | None]
    agreement: Mapped[str | None] = mapped_column(String(100))
    signed_on: Mapped[date | None]
    submitted_name: Mapped[str | None] = mapped_column(String(250))
    phone: Mapped[str | None] = mapped_column(String(32))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    invitation: Mapped[str | None] = mapped_column(String(64), unique=True)
    invite_until: Mapped[datetime | None] = mapped_column(UTCDateTime)
    session: Mapped[str | None] = mapped_column(String(64), unique=True)
    session_until: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IndividualEvent(Base, TimestampMixin):
    __tablename__ = "individual_events"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("individuals.id"), index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(30))
    text: Mapped[str] = mapped_column(Text)
    file_key: Mapped[str | None] = mapped_column(String(255))
    request_id: Mapped[uuid.UUID | None]
    due: Mapped[date | None]
    nonce: Mapped[uuid.UUID | None] = mapped_column(unique=True)


class IndividualRead(Base):
    __tablename__ = "individual_reads"
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("individuals.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    seen_at: Mapped[datetime] = mapped_column(UTCDateTime)
    event_id: Mapped[uuid.UUID]


class IndividualDelivery(Base):
    __tablename__ = "individual_deliveries"
    event_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("individual_events.id", ondelete="CASCADE"), primary_key=True
    )
    device: Mapped[uuid.UUID] = mapped_column(ForeignKey("team_devices.id", ondelete="CASCADE"), primary_key=True)
    attempts: Mapped[int] = mapped_column(default=0)
    due: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
