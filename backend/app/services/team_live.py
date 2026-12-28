"""Ephemeral Redis channels carry invalidations only, never message contents."""

import asyncio
import json
from contextlib import suppress
from time import monotonic, time
from uuid import UUID, uuid4

import structlog
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.security import HTTPAuthorizationCredentials
from redis.exceptions import RedisError
from sqlalchemy import select

from app.config import settings
from app.core.dependencies import get_current_user
from app.core.redis import redis_client as redis
from app.database import async_session
from app.models.team import Member
from app.services.team import access, allowed, require

router = APIRouter()
log = structlog.get_logger()


async def notify(ids=None, event=None):
    if not settings.TEAM_ENABLED:
        return
    try:
        async with redis.pipeline(transaction=False) as pipe:
            for channel in ["team:directory"] if ids is None else [f"team:user:{i}" for i in ids]:
                pipe.publish(channel, json.dumps(event or {"type": "refresh"}))
            await asyncio.wait_for(pipe.execute(), 1)
    except (RedisError, TimeoutError):
        log.warning("team_live_unavailable")


@router.websocket("/ws/team")
async def live(ws: WebSocket):
    if not settings.TEAM_ENABLED:
        await ws.close()
        return
    await ws.accept()
    key = None
    try:
        token = await asyncio.wait_for(ws.receive_text(), 5)
        auth = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        async with async_session() as db:
            user = await get_current_user(auth, db)
            require(allowed(user))
            uid = user.id
        key = f"{uid}:{uuid4()}"
        last = 0.0
        heartbeat = 0.0
        async with redis.pubsub() as sub:
            await sub.subscribe("team:directory", f"team:user:{uid}")
            log.info("team_socket_connected")
            await ws.send_json({"type": "refresh"})
            while settings.TEAM_ENABLED:
                if monotonic() - heartbeat > 15:
                    async with async_session() as db:
                        require(allowed(await get_current_user(auth, db)))
                    heartbeat = monotonic()
                    now = time()
                    await redis.zadd("team:online", {key: now})
                    await redis.set(f"team:last:{uid}", str(int(now)), ex=2592000)
                    await redis.zremrangebyscore("team:online", 0, now - 40)
                    peers = {k.split(":")[0] for k in await redis.zrange("team:online", 0, -1)}
                    await ws.send_json({"type": "online", "ids": list(peers)})
                msg = await sub.get_message(ignore_subscribe_messages=True, timeout=0.15)
                if msg:
                    event = json.loads(msg["data"])
                    if event["type"] == "typing":
                        async with async_session() as db:
                            ok = await db.scalar(
                                select(Member.id).where(
                                    Member.thread == UUID(event["room"]), Member.user_id == uid, Member.end.is_(None)
                                )
                            )
                            if not ok:
                                continue
                    await ws.send_json(event)
                try:
                    raw = await asyncio.wait_for(ws.receive_text(), 0.12)
                except TimeoutError:
                    continue
                if len(raw) > 64 or monotonic() - last < 0.6:
                    continue
                last = monotonic()
                async with async_session() as db:
                    require(allowed(await get_current_user(auth, db)))
                    _, members = await access(db, UUID(raw), uid)
                await notify(set(members) - {uid}, {"type": "typing", "room": raw, "user": str(uid)})
    except (WebSocketDisconnect, HTTPException, TimeoutError, ValueError, RedisError):
        with suppress(RuntimeError, WebSocketDisconnect):
            await ws.close(code=1008)
    finally:
        if key:
            with suppress(RedisError):
                await redis.zrem("team:online", key)
