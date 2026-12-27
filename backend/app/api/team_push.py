"""Opt-in subscriptions. Never accept arbitrary outbound URLs."""

import re
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import delete

from app.api.team import DB, Me, commit
from app.config import settings
from app.models.team import Device
from app.services.team import require

router = APIRouter(prefix="/team", tags=["team"])


class Subscription(BaseModel):
    endpoint: str = Field(max_length=1800)
    p256dh: str = Field(pattern=r"^[A-Za-z0-9_-]{87}$")
    auth: str = Field(pattern=r"^[A-Za-z0-9_-]{22}$")
    preview: bool = False
    silent: bool = False


@router.put("/devices/{did}")
async def subscribe(did: UUID, body: Subscription, db: DB, me: Me):
    require(settings.TEAM_PUSH_PUBLIC, "Сервер уведомлений не настроен", 503)
    try:
        url = urlsplit(body.endpoint)
    except ValueError:
        require(False, "Некорректная подписка", 422)
    require(
        url.scheme == "https"
        and re.fullmatch(
            r"fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com", url.netloc
        )
        and url.path.startswith("/")
        and not url.fragment,
        "Некорректная подписка",
        422,
    )
    device = await db.get(Device, did)
    require(not device or device.user_id == me.id)
    if not device:
        device = Device(id=did, user_id=me.id)
    device.endpoint = body.endpoint
    device.keys = {"auth": body.auth, "p256dh": body.p256dh}
    device.preview, device.silent = body.preview, body.silent
    db.add(device)
    await commit(db)
    return {"ok": True}


@router.delete("/devices/{did}")
async def forget(did: UUID, db: DB, me: Me):
    await db.execute(delete(Device).where(Device.id == did, Device.user_id == me.id))
    await commit(db)
    return {"ok": True}
