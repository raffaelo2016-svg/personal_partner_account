"""Isolated delivery worker. Run with python -m app.services.team_push."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import structlog
from sqlalchemy import select

from app.config import settings
from app.database import async_session
from app.models.individual import Individual, IndividualDelivery, IndividualEvent, IndividualRead
from app.models.team import Delivery, Device, Member, Post, Staff
from app.models.user import User
from app.services.team import allowed, muted

log = structlog.get_logger()


async def deliver(db, send):
    now = datetime.now(UTC)
    job = await db.scalar(
        select(Delivery).where(Delivery.due <= now).order_by(Delivery.due).limit(1).with_for_update(skip_locked=True)
    )
    if not job:
        return False
    device = await db.get(Device, job.device)
    post = await db.get(Post, job.post)
    if not device or not post or post.deleted:
        await db.delete(job)
        return True
    uid = device.user_id
    member = await db.scalar(
        select(Member).where(
            Member.user_id == uid,
            Member.thread == post.thread,
            Member.end.is_(None),
            Member.start <= post.seq,
            Member.seen < post.seq,
        )
    )
    staff = await db.get(Staff, uid)
    if member and not muted(member) and allowed(await db.get(User, uid)) and not (staff and staff.presence == "dnd"):
        payload = dict(
            event=str(post.id),
            user=str(uid),
            room=str(post.thread),
            seq=post.seq,
            silent=device.silent,
            body=(post.body[:90] if device.preview else "")
            or ("Вас упомянули" if str(uid) in (post.details or {}).get("mentions", []) else "Новое сообщение"),
        )
        return await dispatch(db, send, device, job, payload, now)
    await db.delete(job)
    return True


async def deliver_client(db, send):
    now = datetime.now(UTC)
    job = await db.scalar(
        select(IndividualDelivery)
        .where(IndividualDelivery.due <= now)
        .order_by(IndividualDelivery.due)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if not job:
        return False
    device = await db.get(Device, job.device)
    entry = await db.get(IndividualEvent, job.event_id)
    if entry and device and entry.actor_id is None and entry.kind in ("message", "chat_file"):
        uid = device.user_id
        p = await db.get(Individual, entry.person_id)
        read = await db.get(IndividualRead, (entry.person_id, uid))
        staff = await db.get(Staff, uid)
        if (
            p
            and p.owner_id == uid
            and p.state in ("active", "contract")
            and (not read or (read.seen_at, read.event_id) < (entry.created_at, entry.id))
            and allowed(await db.get(User, uid))
            and not (staff and staff.presence == "dnd")
        ):
            payload = dict(
                event=str(entry.id),
                user=str(uid),
                person=str(p.id),
                silent=device.silent,
                body="Новое сообщение от клиента",
            )
            return await dispatch(db, send, device, job, payload, now)
    await db.delete(job)
    return True


async def dispatch(db, send, device, job, payload, now):
    try:
        await asyncio.to_thread(
            send,
            subscription_info={"endpoint": device.endpoint, "keys": device.keys},
            data=json.dumps(payload, ensure_ascii=False),
            vapid_private_key=settings.TEAM_PUSH_PRIVATE,
            vapid_claims={"sub": settings.TEAM_PUSH_CONTACT},
            ttl=1800,
            timeout=8,
        )
    except Exception as exc:
        code = getattr(getattr(exc, "response", None), "status_code", None)
        log.warning("team_push_failed", status=code)
        if code in (404, 410):
            await db.delete(device)
        elif job.attempts < 4:
            job.attempts += 1
            job.due = now + timedelta(seconds=5**job.attempts)
            return True
    await db.delete(job)
    return True


async def run():
    ready = Path("/tmp/push-ready")
    while not settings.TEAM_ENABLED:
        ready.touch()
        await asyncio.sleep(30)
    if not all(
        [settings.TEAM_ENABLED, settings.TEAM_PUSH_PUBLIC, settings.TEAM_PUSH_PRIVATE, settings.TEAM_PUSH_CONTACT]
    ):
        raise SystemExit("Уведомления команды отключены или не настроены")
    from pywebpush import webpush

    while True:
        async with async_session.begin() as db:
            sent = await deliver(db, webpush)
        async with async_session.begin() as db:
            client_sent = await deliver_client(db, webpush)
        ready.touch()
        if not sent and not client_sent:
            await asyncio.sleep(0.5)


if __name__ == "__main__":
    asyncio.run(run())
