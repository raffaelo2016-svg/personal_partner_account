import asyncio
from contextlib import suppress
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response, UploadFile
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from redis.exceptions import RedisError
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.dependencies import get_current_user
from app.core.redis import redis_client
from app.database import get_db
from app.models.audit_log import AuditLog
from app.models.team import Department, Favourite, Member, Staff, Thread, Topic
from app.models.user import User
from app.services.admin_access_service import update_admin
from app.services.avatar_service import delete_avatar, read_avatar_upload, store_avatar
from app.services.s3_service import download_file_async
from app.services.team import STAFF, allowed, can_manage, check_chain, employee, require
from app.services.team_live import notify

DB = Annotated[AsyncSession, Depends(get_db)]


async def staff(response: Response, user: Annotated[User, Depends(get_current_user)]):
    require(settings.TEAM_ENABLED, "Раздел отключён", 404)
    require(allowed(user), "Доступ только для сотрудников")
    response.headers["Cache-Control"] = "private, no-store"
    return user


Me = Annotated[User, Depends(staff)]
router = APIRouter(prefix="/team", tags=["team"])


async def commit(db):
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        require(False, "Запись уже существует. Обновите данные", 409)


def journal(db, me, target, action, details):
    db.add(
        AuditLog(
            user_id=str(me.id), target_id=str(target), target_type="team", action="team." + action, details=details
        )
    )


@router.get("/directory")
async def directory(db: DB, me: Me):
    manage = await can_manage(db, me)
    stars = set(await db.scalars(select(Favourite.colleague).where(Favourite.user_id == me.id)))
    people = []
    for u, p in await db.execute(
        select(User, Staff)
        .outerjoin(Staff, Staff.user_id == User.id)
        .where(*STAFF)
        .order_by(User.full_name, User.email)
    ):
        people.append(
            dict(
                id=u.id,
                name=u.full_name or u.email,
                position=u.position,
                role=u.role if manage else None,
                active=u.is_active,
                avatar=bool(u.avatar_key),
                email=u.email,
                phone=u.phone,
                hours=u.working_hours,
                bio=u.bio,
                extension=p.extension if p else None,
                department=p.department if p else None,
                manager=p.manager if p else None,
                head=bool(p and p.head),
                presence=p.presence if p else "normal",
                topics=p.topics if p else [],
                favourite=u.id in stars,
                manage_team=bool(p and p.manage_team) if me.is_super_admin else None,
            )
        )
    if people:
        with suppress(RedisError, TimeoutError):
            times = await asyncio.wait_for(redis_client.mget([f"team:last:{p['id']}" for p in people]), 0.4)
            for person, ts in zip(people, times, strict=True):
                if ts:
                    person["last_seen"] = int(ts)
    departments = list(await db.scalars(select(Department).order_by(Department.name)))
    topics = list(await db.scalars(select(Topic).order_by(Topic.name)))
    return dict(
        people=people,
        departments=departments,
        topics=topics,
        manage=manage,
        super_admin=me.is_super_admin,
        me=me.id,
        push_key=settings.TEAM_PUSH_PUBLIC,
    )


class Named(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=2, max_length=100)
    id: UUID | None = None


class DepartmentForm(Named):
    lead: UUID | None = None


class TopicForm(Named):
    aliases: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(default_factory=list, max_length=20)


async def save_catalog(db, me, body, model):
    require(await can_manage(db, me))
    item = await db.get(model, body.id) if body.id else model()
    require(item, "Запись не найдена", 404)
    for key, value in body.model_dump(exclude={"id"}).items():
        setattr(item, key, value)
    db.add(item)
    journal(db, me, body.id or body.name, "catalog", body.model_dump(mode="json"))
    await commit(db)
    await notify()
    return {"id": item.id}


@router.put("/departments")
async def department(db: DB, me: Me, body: DepartmentForm):
    if body.lead:
        require(await can_manage(db, me))
        await employee(db, body.lead)
    return await save_catalog(db, me, body, Department)


@router.put("/topics")
async def topic(db: DB, me: Me, body: TopicForm):
    return await save_catalog(db, me, body, Topic)


class ProfileForm(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    position: str = Field(min_length=1, max_length=120)
    department: UUID
    manager: UUID | None = None
    head: bool = False
    topics: list[UUID] = Field(default_factory=list, max_length=5)
    phone: str = Field(default="", max_length=30)
    extension: str = Field(default="", max_length=12)
    email: EmailStr = Field(max_length=255)
    manage_team: bool | None = None


@router.put("/people/{uid}")
async def profile(uid: UUID, body: ProfileForm, db: DB, me: Me):
    require(await can_manage(db, me))
    # Serialize edits of the graph, including simultaneous A→B and B→A.
    await db.execute(select(User.id).where(*STAFF).order_by(User.id).with_for_update())
    u = await employee(db, uid)
    p = await db.get(Staff, uid) or Staff(user_id=uid)
    require(await db.get(Department, body.department), "Выберите отдел", 422)
    if body.manager:
        await employee(db, body.manager)
    require(body.head == (body.manager is None), "Укажите руководителя или выберите главу компании", 422)
    parents = dict((await db.execute(select(Staff.user_id, Staff.manager))).all())
    check_chain(uid, body.manager, parents)
    if body.head:
        other = await db.scalar(select(Staff).where(Staff.head.is_(True), Staff.user_id != uid))
        require(not other, "Сначала переназначьте действующего главу компании", 409)
    if body.manage_team is not None:
        require(me.is_super_admin)
        p.manage_team = body.manage_team
    if body.topics:
        count = await db.scalar(select(func.count()).select_from(Topic).where(Topic.id.in_(body.topics)))
        require(count == len(body.topics), "Проверьте список тем", 422)
    # Changing the login / recovery address is reserved for a super admin.
    if u.email.lower() != body.email.lower():
        require(me.is_super_admin, "Рабочую почту меняет супер-администратор")
        duplicate = await db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower(), User.id != uid))
        require(not duplicate, "Эта почта уже занята", 409)
        u.email = body.email.lower()
    u.full_name, u.position, u.phone = body.name, body.position, body.phone
    p.manager, p.head, p.extension = body.manager, body.head or None, body.extension
    p.topics = [str(i) for i in body.topics]
    changed = p.department and p.department != body.department
    if changed:
        active_groups = select(Member.thread).where(Member.user_id == uid, Member.end.is_(None))
        await db.execute(
            update(Thread)
            .where(Thread.id.in_(active_groups), Thread.pair.is_(None))
            .values(review=True, updated_at=Thread.updated_at)
        )
    p.department = body.department
    db.add(p)
    journal(db, me, uid, "profile", body.model_dump(mode="json"))
    await commit(db)
    await notify()
    return {"review_groups": bool(changed)}


@router.put("/people/{uid}/active")
async def active(uid: UUID, value: bool, db: DB, me: Me):
    require(await can_manage(db, me))
    u = await employee(db, uid, archived=True)
    require(me.is_super_admin or (not u.is_super_admin and uid != me.id and not value))
    if not value:
        reports = await db.scalar(
            select(Staff.user_id)
            .join(User, Staff.user_id == User.id)
            .where(Staff.manager == uid, User.is_active.is_(True))
        )
        require(not reports, "Сначала переназначьте подчинённых", 409)
    if me.is_super_admin:
        await update_admin(db, target_id=uid, actor=me, is_active=value)
    else:
        from app.services.team import revoke_staff

        u.is_active = False
        await revoke_staff(db, uid, me.id, u.full_name or u.email)
    journal(db, me, uid, "active", {"active": value})
    await commit(db)
    await notify()
    return {"ok": True}


@router.put("/people/{uid}/favourite")
async def favourite(uid: UUID, value: bool, db: DB, me: Me):
    await employee(db, uid, archived=True)
    require(uid != me.id, "Выберите коллегу", 422)
    item = await db.get(Favourite, (me.id, uid))
    if value and not item:
        db.add(Favourite(user_id=me.id, colleague=uid))
    if not value and item:
        await db.delete(item)
    await commit(db)
    await notify([me.id])
    return {"ok": True}


@router.put("/presence")
async def presence(value: Literal["normal", "busy", "dnd"], db: DB, me: Me):
    p = await db.get(Staff, me.id) or Staff(user_id=me.id)
    p.presence = value
    db.add(p)
    await commit(db)
    await notify()
    return {"ok": True}


@router.get("/people/{uid}/avatar")
async def avatar(uid: UUID, db: DB, me: Me):
    u = await employee(db, uid, archived=True)
    require(u.avatar_key, "Фото отсутствует", 404)
    data = await download_file_async(u.avatar_key)
    return Response(
        data,
        media_type="image/" + u.avatar_key.split(".")[-1].replace("jpg", "jpeg"),
        headers={"Cache-Control": "private, no-store"},
    )


@router.put("/people/{uid}/avatar")
async def photo(uid: UUID, file: UploadFile, db: DB, me: Me):
    require(await can_manage(db, me))
    u = await employee(db, uid)
    old = u.avatar_key
    u.avatar_key = await store_avatar(u, *await read_avatar_upload(file))
    journal(db, me, uid, "avatar", {"changed": True})
    await commit(db)
    await delete_avatar(old)
    await notify()
    return {"ok": True}
