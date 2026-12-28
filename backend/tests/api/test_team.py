from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.api import team, team_chat, team_push
from app.config import settings
from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.team import Delivery, Device
from app.models.user import User
from app.services import s3_service
from app.services.team_push import deliver


@pytest.fixture
async def env(db_session, monkeypatch):
    app = FastAPI()
    monkeypatch.setattr(settings, "TEAM_ENABLED", True)
    monkeypatch.setattr(settings, "TEAM_PUSH_PUBLIC", "test")
    for module in (team, team_chat, team_push):
        app.include_router(module.router)
        monkeypatch.setattr(module, "notify", AsyncMock(), raising=False)
    users = [
        User(
            id=uuid4(),
            full_name="Коллега " + str(i),
            email=f"user{i}@example.org",
            hashed_password="x",
            role=role,
            is_legacy_shared=i == 6,
        )
        for i, role in enumerate(["super_admin", "admin", "admin", "admin", "partner", "agent", "admin"])
    ]
    db_session.add_all(users)
    await db_session.commit()

    async def get_session():
        return db_session

    app.dependency_overrides[get_db] = get_session
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test/team/") as client:

        def as_user(i):
            app.dependency_overrides[get_current_user] = lambda: users[i]
            return client

        yield as_user, [str(u.id) for u in users]


async def new(as_user, ids, group=False):
    body = {"users": ids[1:3], "title": "Группа"} if group else {"users": [ids[1]]}
    created = await as_user(0).post("rooms", json=body)
    assert created.status_code == 200, created.text
    return "rooms/" + created.json()["id"]


def message(text="Добрый день"):
    return {"request_id": str(uuid4()), "text": text}


async def test_roles_and_favourites(env, monkeypatch):
    a, ids = env
    for i in (4, 5, 6):
        assert (await a(i).get("directory")).status_code == 403
    assert (await a(1).put("departments", json={"name": "Право"})).status_code == 403
    assert (await a(1).put(f"people/{ids[0]}/favourite?value=true")).is_success
    assert sum(u["favourite"] for u in (await a(1).get("directory")).json()["people"]) == 1
    assert not any(u["favourite"] for u in (await a(2).get("directory")).json()["people"])
    monkeypatch.setattr(settings, "TEAM_ENABLED", False)
    assert (await a(0).get("rooms")).status_code == 404


async def test_cycle_and_archive(env):
    a, ids = env
    dep = (await a(0).put("departments", json={"name": "Юристы"})).json()["id"]

    async def edit(i, manager):
        return await a(0).put(
            f"people/{ids[i]}",
            json=dict(
                name="Иванов Иван", email=f"user{i}@example.org", position="Юрист", manager=ids[manager], department=dep
            ),
        )

    assert (await edit(1, 2)).is_success
    assert (await edit(2, 1)).status_code == 409
    assert (await edit(3, 3)).status_code == 409
    assert (await a(0).put(f"people/{ids[2]}/active?value=false")).status_code == 409


async def test_pair_and_read(env):
    a, ids = env
    r = await new(a, ids)
    assert (await a(1).post("rooms", json={"users": [ids[0]]})).json()["id"] == r.split("/")[1]
    body = message()
    for _ in range(2):
        assert (await a(0).post(r + "/messages", data=body)).json() == {"seq": 1}
    assert (await a(1).get("rooms")).json()[0]["unread"] == 1
    assert (await a(1).put(r + "/read?seq=1")).is_success
    assert (await a(0).get("rooms")).json()[0]["peer_read"] == 1
    assert (await a(2).get(r + "/messages")).status_code == 403
    assert (await a(0).post(r + "/messages", data=message(" "))).status_code == 422
    assert (await a(0).post(r + "/messages", data=message("a" * 4001))).status_code == 422


async def test_membership_isolation(env, monkeypatch):
    a, ids = env
    r = await new(a, ids, True)
    monkeypatch.setattr(s3_service, "upload_object_async", AsyncMock())
    monkeypatch.setattr(s3_service, "download_file_async", AsyncMock(return_value=b"abc"))
    assert (await a(0).post(r + "/messages", data=message(), files={"files": ("a.jpg", b"bad")})).status_code == 422
    assert (await a(0).post(r + "/messages", data=message(), files={"files": ("a.pdf", b"%PDF-1.6")})).is_success
    fid = "files/" + (await a(1).get(r + "/messages")).json()[0]["files"][0]["id"]
    assert (await a(1).get(fid)).content == b"abc"
    assert (await a(3).get(fid)).status_code == 403
    assert (await a(1).patch(r, json={"action": "add", "user": ids[3]})).status_code == 403
    assert (await a(0).patch(r, json={"action": "leave"})).status_code == 409
    assert (await a(0).patch(r, json={"action": "remove", "user": ids[1]})).is_success
    assert (await a(1).get(r + "/messages")).status_code == 403
    assert (await a(0).patch(r, json={"action": "add", "user": ids[1]})).is_success
    assert (await a(1).get(fid)).status_code == 403
    assert (await a(1).get(r + "/messages?around=1")).status_code == 404
    assert all(p["system"] for p in (await a(1).get(r + "/messages")).json())
    assert (await a(1).get("rooms")).json()[0]["unread"] == 0


async def test_push(env, db_session):
    a, ids = env
    r = await new(a, ids)
    device = "devices/" + str(uuid4())
    body = dict(endpoint="https://example.org/test", auth="a" * 22, p256dh="a" * 87)
    assert (await a(1).put(device, json=body)).status_code == 422
    body["endpoint"] = "https://fcm.googleapis.com/test"
    assert (await a(1).put(device, json=body)).is_success
    assert (await a(0).post(r + "/messages", data=message())).is_success
    # An active tab gets time to mark the message as read before push.
    send = Mock()
    assert not await deliver(db_session, send)
    pending = await db_session.scalar(select(Delivery))
    from datetime import UTC, datetime

    pending.due = datetime.now(UTC)
    await db_session.flush()
    assert await deliver(db_session, send)
    await db_session.commit()
    assert send.call_count == 1 and "Добрый день" not in send.call_args.kwargs["data"]
    assert not await deliver(db_session, send)
    await a(1).put("presence?value=dnd")
    await a(0).post(r + "/messages", data=message())
    assert not await deliver(db_session, send)
    assert not await db_session.scalar(select(Delivery))
    assert (await a(1).get("rooms")).json()[0]["unread"] == 2
    assert (await a(1).delete(device)).is_success
    assert not await db_session.scalar(select(Device))


async def test_blocked_owner_and_recovery(env, monkeypatch):
    from app.services import admin_access_service

    monkeypatch.setattr(admin_access_service, "audit_log", Mock())
    a, ids = env
    group = (await a(1).post("rooms", json={"users": ids[2:4], "title": "Проект"})).json()["id"]
    r = "rooms/" + group
    assert (await a(2).post(r + "/messages", data=message())).is_success
    assert (await a(0).put(f"people/{ids[1]}/active?value=false")).is_success
    assert (await a(1).get("rooms")).status_code == 403
    assert (await a(0).get("orphaned")).json()[0]["id"] == group
    assert (await a(0).patch(r, json={"action": "recover", "user": ids[2]})).is_success
    assert (await a(0).get(r + "/messages")).status_code == 403
    assert (await a(0).put(f"people/{ids[1]}/active?value=true")).is_success
    assert (await a(1).get(r + "/messages")).status_code == 403
    assert (await a(2).patch(r, json={"action": "add", "user": ids[1]})).is_success
    assert all(p["system"] for p in (await a(1).get(r + "/messages")).json())


async def test_history_pages_and_archive(env, monkeypatch):
    from app.services import admin_access_service

    monkeypatch.setattr(admin_access_service, "audit_log", Mock())
    a, ids = env
    r = await new(a, ids)
    for n in range(51):
        assert (await a(1).post(r + "/messages", data=message(str(n)))).is_success
    items = (await a(0).get(r + "/messages")).json()
    assert len(items) == 50 and items[0]["seq"] == 2
    assert len((await a(0).get(r + "/messages?before=2")).json()) == 1
    assert (await a(0).get(r + "/messages?around=1")).json()[0]["seq"] == 1
    assert (await a(0).put(f"people/{ids[1]}/active?value=false")).is_success
    assert (await a(0).post(r + "/messages", data=message())).status_code == 404
    assert len((await a(0).get(r + "/messages")).json()) == 50


async def test_push_checks_access_at_dispatch(env, db_session):
    from datetime import UTC, datetime

    a, ids = env
    r = await new(a, ids, True)
    device = "devices/" + str(uuid4())
    body = dict(endpoint="https://web.push.apple.com/test", auth="a" * 22, p256dh="a" * 87)
    assert (await a(1).put(device, json=body)).is_success
    assert (await a(2).put(device, json=body)).status_code == 403
    assert (await a(0).post(r + "/messages", data=message())).is_success
    pending = await db_session.scalar(select(Delivery))
    assert pending
    pending.due = datetime.now(UTC)
    await db_session.flush()
    assert (await a(0).patch(r, json={"action": "remove", "user": ids[1]})).is_success
    send = Mock()
    assert await deliver(db_session, send)
    send.assert_not_called()


async def test_transfer_does_not_create_membership(env):
    a, ids = env
    r = await new(a, ids, True)
    for name in ["Арбитраж", "Финансы"]:
        dept = (await a(0).put("departments", json={"name": name})).json()["id"]
        form = dict(name="Иван Иванов", position="Юрист", email="user1@example.org", department=dept, manager=ids[0])
        assert (await a(0).put(f"people/{ids[1]}", json=form)).is_success
    assert (await a(0).get("rooms")).json()[0]["review"]
    assert not (await a(1).get("rooms")).json()[0]["review"]
    assert (await a(3).get("rooms")).json() == []
    assert (await a(1).get(r + "/messages")).is_success
    assert (await a(0).patch(r, json={"action": "reviewed"})).is_success
    assert not (await a(0).get("rooms")).json()[0]["review"]


async def test_replies_search_and_rejoining(env, monkeypatch):
    a, ids = env
    monkeypatch.setattr(s3_service, "upload_object_async", AsyncMock())
    r = await new(a, ids, True)
    private = await new(a, ids)
    assert (
        await a(0).post(r + "/messages", data=message(""), files={"files": ("case_12.pdf", b"%PDF-1.6")})
    ).is_success
    src = (await a(1).get(r + "/messages")).json()[0]
    payload = dict(message("Договор готов"), reply_to=src["id"])
    assert (await a(1).post(private + "/messages", data=payload)).status_code == 404
    assert (await a(1).post(r + "/messages", data=payload)).is_success
    assert (await a(1).post(r + "/messages", data=payload)).json()["seq"] == 2
    assert (await a(3).post(r + "/search", json={"text": "case"})).status_code == 403
    assert (await a(0).post(r + "/search", json={"text": "%"})).json()["items"] == []
    hits = (await a(0).post(r + "/search", json={"files_only": True, "text": "CASE_12"})).json()
    assert len(hits["items"]) == 1 and hits["items"][0]["id"] == src["id"]
    assert (await a(0).patch(r, json={"action": "remove", "user": ids[1]})).is_success
    assert (await a(0).patch(r, json={"action": "add", "user": ids[1]})).is_success
    assert (await a(1).post(r + "/messages", data=dict(message(), reply_to=src["id"]))).status_code == 404
    event = (await a(1).get(r + "/messages")).json()[-1]
    assert (await a(1).post(r + "/messages", data=dict(message(), reply_to=event["id"]))).status_code == 404
    assert (await a(2).post(r + "/messages", data=dict(message("Проверено"), reply_to=src["id"]))).is_success
    visible = (await a(0).get(r + "/messages")).json()[-1]
    assert visible["reply"] == dict(id=src["id"], author=ids[0], seq=1, body="", names=["case_12.pdf"])
    assert (await a(1).get(r + "/messages")).json()[-1]["reply"] is None
    assert (await a(1).post(r + "/search", json={"files_only": True})).json()["items"] == []
    assert (await a(1).post(r + "/search", json={"text": "Пров"})).json()["items"][0]["reply"] is None


async def test_direct_reply_with_file_beyond_window(env, monkeypatch):
    a, ids = env
    monkeypatch.setattr(s3_service, "upload_object_async", AsyncMock())
    r = await new(a, ids)
    await a(1).post(r + "/messages", data=message("Первое сообщение"))
    src = (await a(0).get(r + "/messages")).json()[0]
    for i in range(50):
        await a(1).post(r + "/messages", data=message(f"Item {i}"))
    files = {"files": ("answer.rtf", rb"{\rtf1 test}")}
    assert (await a(0).post(r + "/messages", data=dict(message(""), reply_to=src["id"]), files=files)).is_success
    answer = (await a(1).get(r + "/messages")).json()[-1]
    assert answer["reply"]["body"] == "Первое сообщение"
    assert answer["files"][0]["name"] == "answer.rtf"
    first = (await a(1).post(r + "/search", json={"text": "item"})).json()
    second = (await a(1).post(r + "/search", json={"text": "item", "before": first["items"][-1]["seq"]})).json()
    assert first["more"] and not second["more"]
    assert [p["seq"] for p in first["items"] + second["items"]] == list(range(51, 1, -1))


async def test_team_features(env, monkeypatch):
    a, ids = env
    r = await new(a, ids, True)
    dm = await new(a, ids)
    monkeypatch.setattr(s3_service, "upload_object_async", AsyncMock())
    monkeypatch.setattr(s3_service, "download_file_async", AsyncMock(return_value=b"%PDF-1.6"))
    files = [("files", (f"{i}.pdf", b"%PDF-1.6")) for i in range(10)]
    assert (await a(0).post(r + "/messages", data=message(), files=files)).is_success
    assert (await a(0).post(r + "/messages", data=message(), files=files + files[:1])).status_code == 422

    async def item(who=0):
        return (await a(who).get(r + "/messages")).json()[0]

    post = await item()
    fid = "files/" + post["files"][0]["id"]
    assert (await a(1).get(r + "/archive/" + post["id"])).content.startswith(b"PK")
    assert (await a(3).get(r + "/archive/" + post["id"])).status_code == 403
    assert (await a(1).put(r + "/delivered?seq=1")).is_success
    receipt = next(x for x in (await item())["receipts"] if x["user"] == ids[1])
    assert receipt["received"] and not receipt["opened"] and not receipt["seen"]
    await a(1).put(r + "/read?seq=1")
    seen = next(x for x in (await item())["receipts"] if x["user"] == ids[1])
    assert seen["opened"] and seen["received"] == receipt["received"]

    async def act(who, action, **values):
        return await a(who).post(r + "/actions", json=dict(ids=[post["id"]], action=action, **values))

    assert (await act(1, "edit", value="Нет")).status_code == 403
    assert (await act(1, "delete")).status_code == 403
    assert (await act(0, "edit", value="Изменено")).is_success
    assert (await act(1, "pin")).is_success
    assert (await act(1, "react", value="👍")).is_success
    assert (await item())["reactions"]["👍"] == [ids[1]]
    assert (await act(1, "react", value="👍")).is_success
    assert not (await item())["reactions"]
    assert (await act(2, "forward", target=dm.split("/")[-1], request_id=str(uuid4()))).status_code == 403
    assert (await act(0, "forward", target=dm.split("/")[-1], request_id=str(uuid4()))).is_success
    assert (await act(1, "hide")).is_success
    assert (await item(1))["hidden"] and not (await item(1))["files"]
    assert (await a(1).get(fid)).status_code == 403
    assert (await a(1).post("search", json={"kind": "pins"})).json()["items"] == []
    assert (await item())["pinned"]
    assert (await act(0, "delete")).is_success
    assert (await a(2).get(fid)).status_code == 403
    assert (await item(2))["body"] == ""
    copy = (await a(1).get(dm + "/messages")).json()[0]
    assert (await a(1).get("files/" + copy["files"][0]["id"])).is_success
    assert len((await a(1).post("search", json={"kind": "docs"})).json()["items"]) == 1


async def test_group_features(env):
    a, ids = env
    r = await new(a, ids, True)
    assert (await a(0).patch(r, json={"action": "admin", "user": ids[1]})).is_success
    assert (await a(1).patch(r, json={"action": "describe", "description": "Группа"})).is_success
    assert (await a(1).patch(r, json={"action": "admin", "user": ids[2]})).status_code == 403
    for action in ["mute", "pin", "star", "unread"]:
        assert (await a(2).patch(r, json={"action": action, "hours": 1})).is_success
    room = (await a(2).get("rooms")).json()[0]
    assert room["unread"] and room["muted"] and room["mute_until"] and room["prefs"]["pin"] and room["prefs"]["star"]
    assert room["info"]["description"] == "Группа"
    poll = dict(message("Встреча?"), poll='["Да","Нет"]', mentions=ids[1])
    assert (await a(0).post(r + "/messages", data=poll)).is_success
    p = (await a(1).get(r + "/messages")).json()[0]
    assert p["mentions"] == [ids[1]]
    assert (await a(1).post(r + "/actions", json=dict(ids=[p["id"]], action="vote", value="1"))).is_success
    assert (await a(0).get(r + "/messages")).json()[0]["poll"]["votes"] == {ids[1]: 1}
