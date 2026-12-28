import io
import json
import tempfile
import zipfile
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated
from urllib.parse import quote
from uuid import UUID, uuid4

import structlog
from fastapi import APIRouter, Form, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.exc import IntegrityError

from app.api.team import DB, Me, commit, journal
from app.models.team import Attachment, Delivery, Member, Post, PostState, Staff, Thread
from app.services import s3_service
from app.services.avatar_service import delete_avatar, read_avatar_upload
from app.services.team import (
    access,
    append,
    can_manage,
    employee,
    lock_staff,
    muted,
    new_member,
    queue_push,
    remove_member,
    require,
)
from app.services.team_live import notify

router = APIRouter(prefix="/team", tags=["team"])
log = structlog.get_logger()


def visible(uid):
    return ~exists().where(PostState.post == Post.id, PostState.user_id == uid, PostState.hidden.is_(True))


def available(uid):
    return visible(uid) & Post.deleted.is_not(True)


def manager(room, member):
    return room.owner == member.user_id or bool((member.prefs or {}).get("admin"))


class Create(BaseModel):
    users: list[UUID] = Field(min_length=1, max_length=50)
    title: str | None = Field(None, max_length=80)


@router.post("/rooms")
async def create(db: DB, me: Me, body: Create):
    ids = {me.id, *body.users}
    group = body.title is not None
    if group:
        require(
            3 <= len(ids) <= 50 and len(body.title.strip()) >= 2,
            "Группа должна включать от 3 до 50 сотрудников и название от 2 до 80 символов",
            422,
        )
    else:
        require(len(ids) == 2, "Выберите одного коллегу", 422)
    pair = None if group else ":".join(sorted(map(str, ids)))
    await lock_staff(db, ids)
    if pair:
        found = await db.scalar(select(Thread.id).where(Thread.pair == pair))
        if found:
            return {"id": found}
    room = Thread(
        id=uuid4(), title=body.title.strip() if group else None, owner=me.id if group else None, pair=pair, seq=0
    )
    db.add(room)
    try:
        await db.flush()
        db.add_all(new_member(room, i) for i in ids)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        if pair and (existing := await db.scalar(select(Thread.id).where(Thread.pair == pair))):
            return {"id": existing}
        raise
    await notify(ids)
    return {"id": room.id}


@router.get("/rooms")
async def rooms(db: DB, me: Me):
    pairs = (
        await db.execute(
            select(Thread, Member)
            .join(Member, Member.thread == Thread.id)
            .where(Member.user_id == me.id, Member.end.is_(None), Thread.archived.is_(False))
            .order_by(Thread.updated_at.desc())
        )
    ).all()
    ids = [r.id for r, m in pairs]
    if not ids:
        return []
    users = defaultdict(list)
    reads = {}
    admins = defaultdict(list)
    staff = await db.get(Staff, me.id)
    for m in await db.scalars(select(Member).where(Member.thread.in_(ids), Member.end.is_(None))):
        users[m.thread].append(m.user_id)
        if (m.prefs or {}).get("admin"):
            admins[m.thread].append(m.user_id)
        if m.user_id != me.id:
            reads[m.thread] = m.seen
    unread = {
        k: (n, first)
        for k, n, first in await db.execute(
            select(Post.thread, func.count(), func.min(Post.seq))
            .join(Member, Member.thread == Post.thread)
            .where(
                Member.user_id == me.id,
                Member.end.is_(None),
                Post.thread.in_(ids),
                Post.seq >= Member.start,
                Post.seq > Member.seen,
                available(me.id),
                Post.author != me.id,
                Post.system.is_(False),
            )
            .group_by(Post.thread)
        )
    }
    last = {
        p.thread: p
        for p in await db.scalars(
            select(Post)
            .join(Thread, Thread.id == Post.thread)
            .where(Thread.id.in_(ids), Thread.seq == Post.seq, available(me.id))
        )
    }
    result = []
    for r, m in pairs:
        post = last.get(r.id) if r.seq >= m.start else None
        count, first = unread.get(r.id, (0, None))
        result.append(
            dict(
                id=r.id,
                title=r.title,
                group=not r.pair,
                owner=r.owner,
                users=users[r.id],
                muted=muted(m),
                mute_until=m.mute_until if muted(m) else None,
                admins=admins[r.id],
                info=r.info or {},
                prefs=m.prefs or {},
                delivered=m.delivered or m.seen,
                dnd=bool(staff and staff.presence == "dnd"),
                author=post.author if post and not post.system else None,
                mentioned=bool(post and str(me.id) in (post.details or {}).get("mentions", [])),
                review=r.review and r.owner == me.id,
                start=m.start,
                seq=r.seq,
                period=m.id,
                unread=count or int(bool((m.prefs or {}).get("unread"))),
                first=first,
                seen=m.seen,
                peer_read=reads.get(r.id, 0) if r.pair else None,
                updated=r.updated_at,
                preview=(post.body[:140] or "Вложение")
                if post
                else ("Сообщение удалено" if r.seq >= m.start else "Начните переписку"),
            )
        )
    return result


@router.get("/orphaned")
async def orphaned(db: DB, me: Me):
    require(await can_manage(db, me))
    groups = {}
    for r, m in await db.execute(
        select(Thread, Member)
        .join(Member, Member.thread == Thread.id)
        .where(Member.end.is_(None), Thread.owner.is_(None), Thread.pair.is_(None), Thread.archived.is_(False))
    ):
        groups.setdefault(r.id, dict(id=r.id, title=r.title, users=[]))["users"].append(m.user_id)
    return list(groups.values())


class Change(BaseModel):
    description: str = Field(default="", max_length=500)
    hours: int = Field(default=0, ge=0, le=24)
    action: str
    user: UUID | None = None
    title: str = Field(default="", max_length=80)


@router.patch("/rooms/{rid}")
async def change(rid: UUID, body: Change, db: DB, me: Me):
    action = body.action
    target = body.user
    if action == "recover":
        require(await can_manage(db, me))
        room = await db.scalar(
            select(Thread)
            .where(Thread.id == rid, Thread.owner.is_(None), Thread.pair.is_(None), Thread.archived.is_(False))
            .with_for_update()
        )
        require(room)
        members = {
            m.user_id: m for m in await db.scalars(select(Member).where(Member.thread == rid, Member.end.is_(None)))
        }
        require(target in members)
        await employee(db, target)
        room.owner = target
        journal(db, me, rid, "recover", {"owner": str(target)})
        await commit(db)
        await notify(members)
        return {"ok": True}
    if action == "add" and target:
        await lock_staff(db, {target})
    room, members = await access(db, rid, me.id, lock=True)
    recipients = set(members)
    member = members[me.id]
    if action in ("pin", "unpin", "star", "unstar", "unread", "clear"):
        key = {"unpin": "pin", "unstar": "star", "clear": "unread"}.get(action, action)
        member.prefs = {**(member.prefs or {}), key: action == key}
        recipients = {me.id}
    elif action in ("mute", "unmute"):
        member.mute_until = datetime.now(UTC) + timedelta(hours=body.hours) if action == "mute" and body.hours else None
        members[me.id].muted = action == "mute"
        recipients = {me.id}
    else:
        require(not room.pair)
        require(manager(room, member) or action == "leave")
        if action in ("transfer", "admin", "demote", "reviewed"):
            require(room.owner == me.id)
        if action in ("admin", "demote"):
            require(target in members and target != room.owner)
            members[target].prefs = {**(members[target].prefs or {}), "admin": action == "admin"}
        elif action == "describe":
            room.info = {**(room.info or {}), "description": body.description.strip()}
        elif action == "reviewed":
            room.review = False
        elif action == "rename":
            require(len(body.title.strip()) >= 2, "Укажите название группы", 422)
            room.title = body.title.strip()
        elif action == "add":
            require(target and target not in members and len(members) < 50, "Проверьте состав группы", 409)
            u = await employee(db, target)
            db.add(new_member(room, target))
            recipients.add(target)
            append(db, room, me.id, f"В группу добавлен сотрудник · {u.full_name or u.email}")
        elif action in ("remove", "leave"):
            if action == "leave":
                target = me.id
            require(
                target in members and (target != room.owner or len(members) == 1),
                "Сначала передайте управление группой",
                409,
            )
            require(action == "leave" or room.owner == me.id or not manager(room, members[target]))
            u = await employee(db, target, archived=True)
            await remove_member(db, room, members, target, me.id, u.full_name or u.email)
        elif action == "transfer":
            require(target in members)
            await employee(db, target)
            room.owner = target
            members[target].prefs = {**(members[target].prefs or {}), "admin": False}
        else:
            require(False, "Неизвестное действие", 422)
    await commit(db)
    await notify(recipients)
    return {"ok": True}


@router.get("/rooms/{rid}/messages")
async def messages(rid: UUID, db: DB, me: Me, before: int | None = None, around: int | None = None):
    room, members = await access(db, rid, me.id)
    start = members[me.id].start
    if around is not None:
        require(start <= around <= room.seq, "Сообщение недоступно", 404)
    top = min(room.seq, (before - 1) if before is not None else (around + 24 if around else room.seq))
    rows = list(
        await db.scalars(
            select(Post).where(Post.thread == rid, Post.seq.between(start, top)).order_by(Post.seq.desc()).limit(50)
        )
    )
    return await serialize_posts(db, me.id, members, list(reversed(rows)))


async def serialize_posts(db, uid, members, rows):
    if not rows:
        return []
    # A member may see only their current membership interval, including when resolving quotes.
    ids = {p.reply_to for p in rows if p.reply_to}
    sources = {}
    if ids:
        sources = {
            p.id: p
            for p in await db.scalars(
                select(Post)
                .join(Member, Member.thread == Post.thread)
                .where(
                    Member.user_id == uid,
                    Member.end.is_(None),
                    Post.seq >= Member.start,
                    Post.id.in_(ids),
                    available(uid),
                    Post.system.is_(False),
                )
            )
        }
    files = defaultdict(list)
    states = defaultdict(dict)
    post_ids = {p.id for p in rows}
    for state in await db.scalars(select(PostState).where(PostState.post.in_(post_ids))):
        states[state.post][state.user_id] = state
    for f in await db.scalars(
        select(Attachment).where(Attachment.post.in_(post_ids | sources.keys())).order_by(Attachment.id)
    ):
        files[f.post].append(dict(id=f.id, name=f.name, mime=f.mime, size=f.size))

    result = []
    for p in rows:
        mine = states[p.id].get(uid)
        hidden = bool(mine and mine.hidden)
        removed = hidden or bool(p.deleted)
        item = dict(
            id=p.id,
            room=p.thread,
            seq=p.seq,
            author=p.author,
            body="" if removed else p.body,
            sent=p.sent,
            system=p.system,
            files=[] if removed else files[p.id],
            reply=None,
            deleted=removed,
            hidden=hidden,
        )
        result.append(item)
        if removed:
            continue
        item.update(p.details or {})
        item["pinned"] = bool(p.pinned)
        source = sources.get(p.reply_to)
        if source and source.thread == p.thread:
            item["reply"] = dict(
                id=source.id,
                seq=source.seq,
                author=source.author,
                body=source.body[:240],
                names=[f["name"] for f in files[source.id]],
            )
        if members and not p.system:
            receipts = []
            for user, m in members.items():
                if user == p.author or m.start > p.seq:
                    continue
                state = states[p.id].get(user)
                receipts.append(
                    dict(
                        user=user,
                        seen=m.seen >= p.seq,
                        delivered=max(m.delivered or 0, m.seen) >= p.seq,
                        received=state.received if state else None,
                        opened=state.opened if state else None,
                    )
                )
            item["receipts"] = receipts
    return result


class Search(BaseModel):
    text: str = Field(default="", max_length=150)
    files_only: bool = False
    kind: str = ""
    day: date | None = None
    before: int | None = Field(None, ge=1)
    cursor: UUID | None = None


@router.post("/search")
@router.post("/rooms/{rid}/search")
async def search(body: Search, db: DB, me: Me, rid: UUID | None = None):
    if rid:
        await access(db, rid, me.id)
    term = body.text.strip()
    require(
        term or body.files_only or body.day or body.kind in ("media", "docs", "links", "pins"),
        "Введите текст поиска",
        422,
    )
    query = (
        select(Post)
        .join(Member, Member.thread == Post.thread)
        .join(Thread, Thread.id == Post.thread)
        .where(
            Member.user_id == me.id,
            Member.end.is_(None),
            Post.seq >= Member.start,
            Thread.archived.is_(False),
            Post.system.is_(False),
            available(me.id),
        )
    )
    if rid:
        query = query.where(Post.thread == rid)
        if body.before:
            query = query.where(Post.seq < body.before)
        query = query.order_by(Post.seq.desc())
    else:
        if body.cursor:
            point = await db.scalar(query.where(Post.id == body.cursor))
            require(point, "Обновите поиск", 409)
            query = query.where(or_(Post.sent < point.sent, (Post.sent == point.sent) & (Post.id < point.id)))
        query = query.order_by(Post.sent.desc(), Post.id.desc())
    if body.day:
        start = datetime.combine(body.day, datetime.min.time(), timezone(timedelta(hours=3)))
        query = query.where(Post.sent >= start, Post.sent < start + timedelta(days=1))
    if body.kind == "pins":
        query = query.where(Post.pinned.is_(True))
    if body.kind == "links":
        query = query.where(or_(Post.body.icontains("https://"), Post.body.icontains("http://")))
    if body.files_only or body.kind in ("media", "docs"):
        filt = exists().where(Attachment.post == Post.id)
        if body.kind in ("media", "docs"):
            image = Attachment.mime.startswith("image/")
            filt = filt.where(image if body.kind == "media" else ~image)
        query = query.where(filt)
    if term:
        query = query.where(
            or_(
                Post.body.icontains(term, autoescape=True),
                exists().where(Attachment.post == Post.id, Attachment.name.icontains(term, autoescape=True)),
            )
        )
    rows = list(await db.scalars(query.limit(31)))
    return dict(items=await serialize_posts(db, me.id, None, rows[:30]), more=len(rows) > 30)


async def confirm(db, rid, uid, seq, opened):
    room, members = await access(db, rid, uid, lock=True)
    m = members[uid]
    require(m.start <= seq <= room.seq)
    previous = m.seen if opened else max(m.delivered or 0, m.seen)
    if seq > previous:
        now = datetime.now(UTC)
        rows = await db.execute(
            select(Post, PostState)
            .outerjoin(PostState, (PostState.post == Post.id) & (PostState.user_id == uid))
            .where(
                Post.thread == rid,
                Post.seq.between(max(previous + 1, m.start), seq),
                Post.author != uid,
                Post.system.is_(False),
                Post.deleted.is_not(True),
            )
        )
        for p, state in rows:
            if state is None:
                state = PostState(post=p.id, user_id=uid)
                db.add(state)
            if not state.hidden:
                state.received = state.received or now
                if opened:
                    state.opened = now
        m.delivered = max(seq, m.delivered or 0)
        if opened:
            m.seen = seq
            m.prefs = {**(m.prefs or {}), "unread": False}
        await commit(db)
        await notify(members)
    return {"ok": True}


@router.put("/rooms/{rid}/read")
async def read(rid: UUID, seq: int, db: DB, me: Me):
    return await confirm(db, rid, me.id, seq, True)


@router.put("/rooms/{rid}/delivered")
async def delivered(rid: UUID, seq: int, db: DB, me: Me):
    return await confirm(db, rid, me.id, seq, False)


def mime(name, data):
    ext = Path(name).suffix.lower()
    if ext in [".jpg", ".jpeg"] and data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if ext == ".png" and data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if ext == ".webp" and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if ext == ".rtf" and data.startswith(rb"{\rtf"):
        return "application/rtf"
    if ext == ".pdf" and data.startswith(b"%PDF-"):
        return "application/pdf"
    if ext in [".doc", ".xls"] and data.startswith(bytes.fromhex("d0cf11e0a1b11ae1")):
        stream = "WordDocument" if ext == ".doc" else "Workbook"
        if stream.encode("utf-16le") in data:
            return "application/msword" if ext == ".doc" else "application/vnd.ms-excel"
    if ext in [".docx", ".xlsx"]:
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                word = ext == ".docx"
                z.getinfo("[Content_Types].xml")
                z.getinfo("word/document.xml" if word else "xl/workbook.xml")
                suffix = "wordprocessingml.document" if word else "spreadsheetml.sheet"
                return "application/vnd.openxmlformats-officedocument." + suffix
        except (KeyError, zipfile.BadZipFile):
            pass
    require(False, "Тип или содержимое файла не поддерживается", 422)


@router.post("/rooms/{rid}/messages")
async def send(
    rid: UUID,
    db: DB,
    me: Me,
    request_id: Annotated[UUID, Form()],
    text: Annotated[str, Form(max_length=4000)] = "",
    reply_to: Annotated[UUID | None, Form()] = None,
    poll: Annotated[str, Form(max_length=2000)] = "",
    mentions: Annotated[str, Form(max_length=2000)] = "",
    files: list[UploadFile] | None = None,
):
    text = text.strip()
    require((text or files) and len(files or []) <= 10, "Введите сообщение или выберите до 10 файлов", 422)
    await lock_staff(db, {me.id})
    room, members = await access(db, rid, me.id, lock=True)
    if room.pair:
        await employee(db, next(k for k in members if k != me.id))
    prior = await db.scalar(select(Post).where(Post.thread == rid, Post.author == me.id, Post.request_id == request_id))
    if prior:
        require(prior.seq >= members[me.id].start)
        return {"seq": prior.seq}
    if reply_to is not None:
        source = await db.scalar(
            select(Post.id).where(
                Post.thread == rid,
                Post.id == reply_to,
                available(me.id),
                Post.seq >= members[me.id].start,
                Post.system.is_(False),
            )
        )
        require(source, "Исходное сообщение недоступно", 404)
    details = {}
    if poll:
        try:
            options = json.loads(poll)
        except ValueError:
            options = None
        require(
            not room.pair
            and text
            and isinstance(options, list)
            and 2 <= len(options) <= 10
            and all(isinstance(x, str) and x.strip() and len(x) <= 100 for x in options)
            and len({x.strip().casefold() for x in options}) == len(options),
            "Проверьте варианты опроса",
            422,
        )
        details["poll"] = {"options": options, "votes": {}}
    if mentions:
        details["mentions"] = [str(k) for k in members if str(k) in mentions.split(",") and k != me.id]
    validated = []
    for f in files or []:
        name = Path((f.filename or "").replace(chr(92), "/")).name[:255]
        data = await f.read(52428801)
        require(0 < len(data) <= 52428800, "Файл пуст или превышает 50 МБ", 422)
        kind = mime(name, data)
        validated.append((f, name, kind))
        del data
        await f.seek(0)
    post = append(db, room, me.id, text, request_id)
    post.reply_to = reply_to
    post.details = details
    keys = []
    try:
        await db.flush()
        # Process one spooled file at a time, never build a 500 MiB list in RAM.
        for f, name, kind in validated:
            data = await f.read(52428801)
            fid = uuid4()
            key = f"team/{fid}"
            await s3_service.upload_object_async(data, key, kind)
            keys.append(key)
            db.add(Attachment(id=fid, post=post.id, name=name, mime=kind, size=len(data)))
            del data
        await queue_push(db, post, members)
        await db.commit()
    except Exception:
        await db.rollback()
        log.warning("team_send_failed")
        for key in keys:
            await s3_service.delete_file_async(key)
        raise
    await notify(members)
    return {"seq": post.seq}


@router.get("/files/{fid}")
async def download(fid: UUID, db: DB, me: Me):
    f = await db.scalar(
        select(Attachment)
        .join(Post, Post.id == Attachment.post)
        .join(Member, Member.thread == Post.thread)
        .join(Thread, Thread.id == Post.thread)
        .where(
            Attachment.id == fid,
            available(me.id),
            Member.user_id == me.id,
            Member.end.is_(None),
            Post.seq >= Member.start,
            Thread.archived.is_(False),
        )
    )
    require(f)
    return Response(
        await s3_service.download_file_async(f"team/{f.source or fid}"),
        media_type=f.mime,
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(f.name, safe=""),
        },
    )


class Action(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=50)
    action: str
    value: str = Field(default="", max_length=4000)
    target: UUID | None = None
    request_id: UUID | None = None


@router.post("/rooms/{rid}/actions")
async def actions(rid: UUID, body: Action, db: DB, me: Me):
    action = body.action
    uid = me.id
    if action == "forward":
        require(body.target and body.target != rid and body.request_id, "Выберите другой чат", 422)
        # Consistent lock order for simultaneous forwards in opposite directions.
        for key in sorted([rid, body.target]):
            await access(db, key, uid, lock=True)
        dest, others = await access(db, body.target, uid)
        if dest.pair:
            await employee(db, next(k for k in others if k != uid))
        if await db.scalar(
            select(Post.id).where(Post.thread == dest.id, Post.author == uid, Post.request_id == body.request_id)
        ):
            return {"ok": True}
    room, members = await access(db, rid, uid, lock=True)
    if room.pair and action != "hide":
        await employee(db, next(k for k in members if k != uid))
    posts = list(
        await db.scalars(
            select(Post)
            .where(
                Post.thread == rid,
                Post.seq >= members[uid].start,
                Post.id.in_(body.ids),
                available(uid),
                Post.system.is_(False),
            )
            .order_by(Post.seq)
        )
    )
    require(len(posts) == len(body.ids), "Сообщение недоступно", 404)
    require(len(posts) == 1 or action in ("forward", "delete", "hide"), "Выберите одно сообщение", 422)
    for idx, p in enumerate(posts):
        meta = p.details or {}
        value = body.value.strip()
        if action == "forward":
            copy = append(db, dest, uid, p.body, body.request_id if idx == 0 else uuid4())
            copy.details = {"forwarded": True}
            await db.flush()
            for f in await db.scalars(select(Attachment).where(Attachment.post == p.id)):
                db.add(Attachment(post=copy.id, source=f.source or f.id, name=f.name, mime=f.mime, size=f.size))
            await queue_push(db, copy, others)
        elif action == "hide":
            state = await db.get(PostState, (p.id, uid)) or PostState(post=p.id, user_id=uid)
            state.hidden = True
            db.add(state)
        elif action == "delete":
            require(p.author == uid)
            p.deleted = True
            p.pinned = False
            p.body = ""
            p.details = {}
            await db.execute(delete(Delivery).where(Delivery.post == p.id))
        elif action == "edit":
            require(p.author == uid)
            require(value, "Введите текст", 422)
            p.body = value
            p.details = {**meta, "edited": datetime.now(UTC).isoformat()}
        elif action in ("pin", "unpin"):
            p.pinned = action == "pin"
        elif action == "react":
            require(value in ("👍", "❤️", "🔥", "😂", "😮", "😢", "👎", "✅", "👀", "🙏"), "Выберите реакцию", 422)
            reactions = dict(meta.get("reactions", {}))
            users = reactions.get(value, [])
            key = str(uid)
            reactions[value] = [x for x in users if x != key] if key in users else [*users, key]
            p.details = {**meta, "reactions": {k: v for k, v in reactions.items() if v}}
        elif action == "vote":
            poll = meta.get("poll")
            require(poll and value in map(str, range(len(poll["options"]))), "Вариант не найден", 422)
            p.details = {**meta, "poll": {**poll, "votes": {**poll["votes"], str(uid): int(value)}}}
        else:
            require(False, "Неизвестное действие", 422)
    await commit(db)
    await notify(others if action == "forward" else [uid] if action == "hide" else members)
    return {"ok": True}


@router.post("/rooms/{rid}/avatar")
async def set_picture(rid: UUID, db: DB, me: Me, file: UploadFile):
    room, members = await access(db, rid, me.id, lock=True)
    require(not room.pair and manager(room, members[me.id]))
    data, ext, kind = await read_avatar_upload(file)
    key = f"team/group/{uuid4()}{ext}"
    old = (room.info or {}).get("photo")
    await s3_service.upload_object_async(data, key, kind)
    room.info = {**(room.info or {}), "photo": key}
    await commit(db)
    await delete_avatar(old)
    await notify(members)
    return {"ok": True}


@router.get("/rooms/{rid}/avatar")
async def picture(rid: UUID, db: DB, me: Me):
    room, _ = await access(db, rid, me.id)
    key = (room.info or {}).get("photo")
    require(key, "Нет фото", 404)
    return Response(
        await s3_service.download_file_async(key),
        media_type="image/" + key.split(".")[-1].replace("jpg", "jpeg"),
        headers={"Cache-Control": "private, no-store"},
    )


@router.get("/rooms/{rid}/archive/{pid}")
async def archive(rid: UUID, pid: UUID, db: DB, me: Me):
    _, members = await access(db, rid, me.id)
    files = list(
        await db.scalars(
            select(Attachment)
            .join(Post, Post.id == Attachment.post)
            .where(Post.id == pid, Post.thread == rid, Post.seq >= members[me.id].start, available(me.id))
        )
    )
    require(files, "Вложения недоступны", 404)
    out = tempfile.TemporaryFile()  # noqa: SIM115 - closed by the streaming iterator
    try:
        with zipfile.ZipFile(out, "w") as z:
            for index, f in enumerate(files, 1):
                name = Path(f.name.replace(chr(92), "/")).name
                z.writestr(f"{index:02d}-{name}", await s3_service.download_file_async(f"team/{f.source or f.id}"))
        out.seek(0)
    except BaseException:
        out.close()
        raise

    def chunks():
        with out:
            while data := out.read(262144):
                yield data

    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=documents.zip", "Cache-Control": "private, no-store"},
    )
