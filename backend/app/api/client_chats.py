"""Staff inbox. Reuse the invited person's timeline and existing write permissions."""

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import and_, func, or_, select, tuple_

from app.api.individuals import DB, Admin, commit, no_cache, require, staff_record
from app.core.dependencies import user_can_verify_clients
from app.models.chat import ChatMessage, ChatRoom, ChatRoomReadState
from app.models.client import Client
from app.models.individual import Individual
from app.models.individual import IndividualEvent as Event
from app.models.individual import IndividualRead as Read
from app.models.partner import Partner
from app.models.task import Task
from app.models.task_workspace import TaskMessage, TaskReadState
from app.models.user import User
from app.services.task_service import _manager_scope

router = APIRouter(prefix="/admin/client-chats", tags=["client-chats"], dependencies=[Depends(no_cache)])
KINDS = ("message", "chat_file")
OPEN = ("active", "contract")


def visible(user):
    scope = Individual.state.in_(OPEN)
    return scope if user_can_verify_clients(user) else and_(scope, Individual.owner_id == user.id)


def unread(user):
    return (
        select(Event.person_id, func.count().label("amount"))
        .join(Individual, Individual.id == Event.person_id)
        .outerjoin(Read, and_(Read.person_id == Event.person_id, Read.user_id == user.id))
        .where(
            visible(user),
            Event.kind.in_(KINDS),
            Event.actor_id.is_(None),
            or_(Read.seen_at.is_(None), tuple_(Event.created_at, Event.id) > tuple_(Read.seen_at, Read.event_id)),
        )
        .group_by(Event.person_id)
        .subquery()
    )


@router.get("/counts")
async def counts(db: DB, user: Admin):
    # Do not download room lists, message bodies or personal details for navigation.
    tasks = (
        select(func.count())
        .select_from(TaskMessage)
        .join(Task, Task.id == TaskMessage.task_id)
        .outerjoin(TaskReadState, and_(TaskReadState.task_id == Task.id, TaskReadState.user_id == user.id))
        .where(
            TaskMessage.deleted_at.is_(None),
            or_(TaskMessage.author_id.is_(None), TaskMessage.author_id != user.id),
            or_(TaskReadState.last_read_at.is_(None), TaskMessage.created_at > TaskReadState.last_read_at),
        )
    )
    rooms = (
        select(func.count())
        .select_from(ChatMessage)
        .join(ChatRoom, ChatRoom.id == ChatMessage.room_id)
        .where(ChatMessage.sender_type == "user", ChatMessage.deleted_at.is_(None))
    )
    if not user.is_super_admin:
        tasks = tasks.where(_manager_scope(str(user.id)))
        rooms = rooms.join(Partner, Partner.id == ChatRoom.partner_id).where(
            Partner.manager_user_id == user.id, Partner.deleted_at.is_(None)
        )
    partners = rooms.outerjoin(
        ChatRoomReadState, and_(ChatRoomReadState.room_id == ChatRoom.id, ChatRoomReadState.user_id == user.id)
    ).where(
        ChatRoom.type == "admin",
        or_(ChatRoomReadState.last_read_at.is_(None), ChatMessage.created_at > ChatRoomReadState.last_read_at),
    )
    support = (
        rooms.where(ChatRoom.type == "tech_support", ChatMessage.delivery_status != "read")
        if user.is_super_admin
        else select(0)
    )
    result = await db.execute(
        select(
            partners.scalar_subquery().label("admin"),
            tasks.scalar_subquery().label("tasks"),
            support.scalar_subquery().label("tech_support"),
            select(func.coalesce(func.sum(unread(user).c.amount), 0)).scalar_subquery().label("clients"),
        )
    )
    return dict(result.mappings().one())


@router.get("")
async def inbox(db: DB, user: Admin, client: UUID | None = None, partner: UUID | None = None):
    last = (
        select(Event.id)
        .where(Event.person_id == Individual.id, Event.kind.in_(KINDS))
        .order_by(Event.created_at.desc(), Event.id.desc())
        .limit(1)
        .correlate(Individual)
        .scalar_subquery()
    )
    totals = unread(user)
    query = (
        select(
            Individual.id,
            Individual.name,
            Individual.owner_id,
            User.full_name.label("owner"),
            Client.id.label("client_id"),
            func.coalesce(Client.case_number, Individual.case_number).label("case_number"),
            Partner.id.label("partner_id"),
            Partner.company_name.label("partner"),
            Event.created_at.label("sent"),
            Event.kind,
            func.substr(Event.text, 1, 160).label("preview"),
            (Event.actor_id.is_not(None)).label("staff"),
            func.coalesce(totals.c.amount, 0).label("unread"),
        )
        .select_from(Individual)
        .join(User, User.id == Individual.owner_id)
        .outerjoin(Client, and_(Client.id == Individual.client_id, Client.deleted_at.is_(None)))
        .outerjoin(Partner, and_(Partner.id == Client.partner_id, Partner.deleted_at.is_(None)))
        .outerjoin(Event, Event.id == last)
        .outerjoin(totals, totals.c.person_id == Individual.id)
        .where(visible(user))
        .order_by(Event.created_at.desc().nulls_last(), Individual.name, Individual.id)
    )
    if client:
        query = query.where(Client.id == client)
    if partner:
        query = query.where(Partner.id == partner)
    return [dict(row) for row in (await db.execute(query)).mappings()]


@router.get("/{uid}/messages")
async def messages(uid: UUID, db: DB, user: Admin, before: UUID | None = None):
    p = await staff_record(db, user, uid)
    require(p.state in OPEN, "Чат недоступен", 404)
    query = select(Event).where(Event.person_id == uid, Event.kind.in_(KINDS))
    if before:
        cursor = await db.scalar(query.where(Event.id == before))
        require(cursor, "Сообщение не найдено", 404)
        query = query.where(tuple_(Event.created_at, Event.id) < tuple_(cursor.created_at, cursor.id))
    rows = (await db.scalars(query.order_by(Event.created_at.desc(), Event.id.desc()).limit(51))).all()
    return dict(
        earlier=len(rows) > 50,
        items=[
            dict(id=r.id, text=r.text, kind=r.kind, staff=r.actor_id is not None, when=r.created_at)
            for r in reversed(rows[:50])
        ],
    )


@router.put("/{uid}/read/{event_id}")
async def mark_read(uid: UUID, event_id: UUID, db: DB, user: Admin):
    p = await staff_record(db, user, uid, True)
    require(p.state in OPEN, "Чат недоступен", 404)
    event = await db.get(Event, event_id)
    require(event and event.person_id == uid and event.kind in KINDS, "Сообщение не найдено", 404)
    state = await db.get(Read, (uid, user.id))
    if not state:
        state = Read(person_id=uid, user_id=user.id)
        db.add(state)
    if not state.seen_at or (state.seen_at, state.event_id) < (event.created_at, event.id):
        state.seen_at, state.event_id = event.created_at, event.id
    await commit(db)
    return {"ok": True}
