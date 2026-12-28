"""Team invariants. Lock the conversation before allocating a sequence or changing membership."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.team import Delivery, Department, Device, Member, Post, Staff, Thread
from app.models.user import User

ROLES = ("admin", "super_admin")
STAFF = (User.role.in_(ROLES), User.is_legacy_shared.is_(False), User.id.not_in(settings.TEAM_EXCLUDED_USER_IDS))


def allowed(user):
    return bool(
        user
        and user.id not in settings.TEAM_EXCLUDED_USER_IDS
        and user.is_active
        and user.is_admin
        and not user.is_legacy_shared
    )


def require(ok, message="Нет доступа к переписке", code=403):
    if not ok:
        raise HTTPException(code, message)


async def can_manage(db, me):
    info = await db.get(Staff, me.id)
    return me.is_super_admin or bool(info and info.manage_team)


async def employee(db, uid, *, archived=False):
    user = await db.get(User, uid)
    require(
        user
        and user.id not in settings.TEAM_EXCLUDED_USER_IDS
        and user.is_admin
        and not user.is_legacy_shared
        and (user.is_active or archived),
        "Сотрудник недоступен",
        404,
    )
    return user


async def lock_staff(db, ids):
    people = (
        await db.scalars(
            select(User)
            .where(*STAFF, User.id.in_(ids), User.is_active.is_(True))
            .order_by(User.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()
    require(len(people) == len(ids), "Состав изменился. Проверьте список сотрудников", 409)
    return {p.id: p for p in people}


async def access(db, rid, uid, *, lock=False):
    query = select(Thread).where(Thread.id == rid, Thread.archived.is_(False))
    if lock:
        query = query.with_for_update()
    room = await db.scalar(query)
    members = {m.user_id: m for m in await db.scalars(select(Member).where(Member.thread == rid, Member.end.is_(None)))}
    require(room and uid in members)
    return room, members


def new_member(room, uid):
    return Member(thread=room.id, user_id=uid, start=room.seq + 1, seen=room.seq)


def append(db, room, author, text, request_id=None):
    room.seq += 1
    room.updated_at = datetime.now(UTC)
    post = Post(
        id=uuid4(),
        thread=room.id,
        seq=room.seq,
        author=author,
        body=text,
        system=request_id is None,
        request_id=request_id or uuid4(),
        sent=room.updated_at,
    )
    db.add(post)
    return post


async def remove_member(db, room, members, uid, actor, name):
    member = members.pop(uid)
    member.end = room.seq + 1
    if room.owner == uid:
        room.owner = None
    if not members:
        room.archived = True
    append(db, room, actor, f"{name} больше не участвует в группе")


async def revoke_staff(db: AsyncSession, uid: UUID, actor: UUID, name: str):
    """Also called by the existing emergency lock path. Direct chat stays read-only."""
    await db.execute(delete(Device).where(Device.user_id == uid))
    staff = await db.get(Staff, uid)
    if staff:
        staff.head = None
        staff.manage_team = False
        staff.presence = "normal"
    for dep in await db.scalars(select(Department).where(Department.lead == uid)):
        dep.lead = None
    ids = select(Member.thread).where(Member.user_id == uid, Member.end.is_(None))
    for room in await db.scalars(
        select(Thread).where(Thread.id.in_(ids), Thread.pair.is_(None)).order_by(Thread.id).with_for_update()
    ):
        members = {
            m.user_id: m for m in await db.scalars(select(Member).where(Member.thread == room.id, Member.end.is_(None)))
        }
        if uid in members:
            await remove_member(db, room, members, uid, actor, name)


def muted(member):
    return member.muted and (member.mute_until is None or member.mute_until > datetime.now(UTC))


async def queue_push(db, post, members):
    ids = [k for k, m in members.items() if k != post.author and not muted(m)]
    devices = await db.scalars(
        select(Device)
        .join(User, User.id == Device.user_id)
        .outerjoin(Staff, Staff.user_id == User.id)
        .where(
            *STAFF, User.id.in_(ids), User.is_active.is_(True), (Staff.presence.is_(None)) | (Staff.presence != "dnd")
        )
    )
    for dev in devices:
        db.add(Delivery(post=post.id, device=dev.id, due=post.sent + timedelta(seconds=2)))


def check_chain(uid, manager, parents):
    visited = {uid}
    while manager:
        require(manager not in visited, "Руководитель не может быть подчинённым сотрудника", 409)
        visited.add(manager)
        manager = parents.get(manager)
