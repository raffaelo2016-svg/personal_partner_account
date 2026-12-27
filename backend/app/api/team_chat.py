import io
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Annotated
from urllib.parse import quote
from uuid import UUID, uuid4

import structlog
from fastapi import APIRouter, Form, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.api.team import DB, Me, commit, journal
from app.models.team import Attachment, Member, Post, Thread
from app.services import s3_service
from app.services.team import (
    access,
    append,
    can_manage,
    employee,
    lock_staff,
    new_member,
    queue_push,
    remove_member,
    require,
)
from app.services.team_live import notify

router = APIRouter(prefix="/team", tags=["team"])
log = structlog.get_logger()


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
    for m in await db.scalars(select(Member).where(Member.thread.in_(ids), Member.end.is_(None))):
        users[m.thread].append(m.user_id)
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
                Post.author != me.id,
                Post.system.is_(False),
            )
            .group_by(Post.thread)
        )
    }
    last = {
        p.thread: p
        for p in await db.scalars(
            select(Post).join(Thread, Thread.id == Post.thread).where(Thread.id.in_(ids), Thread.seq == Post.seq)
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
                muted=m.muted,
                review=r.review and r.owner == me.id,
                start=m.start,
                seq=r.seq,
                period=m.id,
                unread=count,
                first=first,
                seen=m.seen,
                peer_read=reads.get(r.id, 0) if r.pair else None,
                updated=r.updated_at,
                preview=(post.body[:140] or "Вложение") if post else "Начните переписку",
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
    if action in ("mute", "unmute"):
        members[me.id].muted = action == "mute"
        recipients = {me.id}
    else:
        require(not room.pair)
        require(room.owner == me.id or action == "leave")
        if action == "reviewed":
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
            u = await employee(db, target, archived=True)
            await remove_member(db, room, members, target, me.id, u.full_name or u.email)
        elif action == "transfer":
            require(target in members)
            await employee(db, target)
            room.owner = target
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
    files = defaultdict(list)
    for f in await db.scalars(select(Attachment).where(Attachment.post.in_([p.id for p in rows]))):
        files[f.post].append(dict(id=f.id, name=f.name, mime=f.mime, size=f.size))
    return [
        dict(id=p.id, seq=p.seq, author=p.author, body=p.body, sent=p.sent, system=p.system, files=files[p.id])
        for p in reversed(rows)
    ]


@router.put("/rooms/{rid}/read")
async def read(rid: UUID, seq: int, db: DB, me: Me):
    room, members = await access(db, rid, me.id, lock=True)
    m = members[me.id]
    require(m.start <= seq <= room.seq)
    if seq > m.seen:
        m.seen = seq
        await commit(db)
        await notify(members if room.pair else [me.id])
    return {"ok": True}


def mime(name, data):
    ext = Path(name).suffix.lower()
    if ext in [".jpg", ".jpeg"] and data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if ext == ".png" and data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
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
    files: list[UploadFile] | None = None,
):
    text = text.strip()
    require((text or files) and len(files or []) <= 5, "Введите сообщение или выберите до 5 файлов", 422)
    await lock_staff(db, {me.id})
    room, members = await access(db, rid, me.id, lock=True)
    if room.pair:
        await employee(db, next(k for k in members if k != me.id))
    prior = await db.scalar(select(Post).where(Post.thread == rid, Post.author == me.id, Post.request_id == request_id))
    if prior:
        require(prior.seq >= members[me.id].start)
        return {"seq": prior.seq}
    uploads = []
    for f in files or []:
        name = Path(f.filename or "").name[:255]
        data = await f.read(10485761)
        require(0 < len(data) <= 10485760, "Файл пуст или превышает 10 МБ", 422)
        uploads.append((name, data, mime(name, data)))
    post = append(db, room, me.id, text, request_id)
    keys = []
    try:
        await db.flush()
        for name, data, kind in uploads:
            fid = uuid4()
            key = f"team/{fid}"
            await s3_service.upload_object_async(data, key, kind)
            keys.append(key)
            db.add(Attachment(id=fid, post=post.id, name=name, mime=kind, size=len(data)))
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
            Member.user_id == me.id,
            Member.end.is_(None),
            Post.seq >= Member.start,
            Thread.archived.is_(False),
        )
    )
    require(f)
    return Response(
        await s3_service.download_file_async(f"team/{fid}"),
        media_type=f.mime,
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(f.name, safe=""),
        },
    )
