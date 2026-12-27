from uuid import uuid4

import pytest

from app.core.dependencies import get_current_user
from app.main import app
from app.models.user import User
from app.services import s3_service

staff = "/api/v1/admin/individuals"
portal = "/api/v1/individual"
headers = {"x-individual-action": "1"}
credentials = {"email": "anna@example.org", "password": "test-password-Only12"}


@pytest.fixture
async def admin(db_session):
    u = User(email="operator@example.org", role="super_admin", hashed_password="unused", full_name="Специалист")
    db_session.add(u)
    await db_session.commit()

    async def current():
        return u

    app.dependency_overrides[get_current_user] = current
    try:
        yield u
    finally:
        app.dependency_overrides.pop(get_current_user, None)


async def new_person(c, kind="full", email="anna@example.org"):
    x = await c.post(
        staff,
        json=dict(name="Анна Клиент", kind=kind, email=email, origin="Внутренний источник", price=150000, months=10),
    )
    assert x.status_code == 200, x.text
    return x.json()


async def register(c, record, email="anna@example.org"):
    return await c.post(
        portal + "/register",
        json={**credentials, "email": email, "token": record["token"], "name": "Анна Клиент", "phone": "+70000000000"},
    )


async def action(c, r, act, **kwargs):
    return await c.post(staff + "/" + r["id"] + "/actions", json={"nonce": str(uuid4()), "action": act, **kwargs})


async def test_access(client, admin):
    r = await new_person(client, "au")
    assert (await client.get(portal + "/me")).status_code == 401
    assert (await register(client, r, "other@example.org")).status_code == 400
    assert (await register(client, r)).status_code == 200
    assert (await register(client, r)).status_code == 400
    assert (await client.get(portal + "/me")).json() == {"state": "review"}
    admin.role = "admin"
    assert (await action(client, r, "approve")).status_code == 403
    admin.role = "super_admin"
    assert (await action(client, r, "approve")).status_code == 200
    assert (await action(client, r, "note", text="internal-only")).status_code == 200
    assert (await action(client, r, "payment", amount=100)).status_code == 409
    data = await client.get(portal + "/me")
    assert data.json()["state"] == "active"
    assert "internal-only" not in data.text and "origin" not in data.text and "price" not in data.text
    assert (await client.post(portal + "/logout", headers=headers)).status_code == 200
    assert (await client.get(portal + "/me")).status_code == 401
    assert (await client.post(portal + "/login", json=credentials)).status_code == 200
    assert (await action(client, r, "revoke")).status_code == 200
    assert (await client.get(portal + "/me")).status_code == 401
    assert (await client.post(portal + "/login", json=credentials)).status_code == 401


async def test_contract_and_files(client, admin, monkeypatch):
    files = {}

    async def upload(payload, name, mime):
        key = str(uuid4())
        files[key] = payload
        return key

    async def download(key):
        return files[key]

    monkeypatch.setattr(s3_service, "upload_file_async", upload)
    monkeypatch.setattr(s3_service, "download_file_async", download)
    r = await new_person(client)
    assert (await register(client, r)).status_code == 200
    assert (await action(client, r, "approve")).status_code == 200
    assert (await client.get(portal + "/me")).json()["state"] == "contract"
    assert (await action(client, r, "payment", amount=1000)).status_code == 409
    assert (
        await client.post(portal + "/files", headers=headers, files={"file": ("bad.pdf", b"bad")})
    ).status_code == 409
    data = b"%PDF-1.4 file"
    assert (
        await client.post(portal + "/files", headers=headers, files={"file": ("contract.pdf", data)})
    ).status_code == 200
    f = (await client.get(portal + "/me")).json()["events"][0]["id"]
    assert (await client.get(portal + "/files/" + f)).content == data
    assert (
        await action(client, r, "activate", text="N1", reference=f, signed="2026-01-10", due="2026-01-11")
    ).status_code == 200
    assert (await action(client, r, "payment", amount=15000)).status_code == 200
    assert (await action(client, r, "payment", amount=150001)).status_code == 409
    assert (await client.get(portal + "/me")).json()["paid"] == 15000
    assert (
        await client.post(portal + "/message", json={"nonce": str(uuid4()), "text": "Здравствуйте"})
    ).status_code == 403
    assert (
        await client.post(portal + "/message", headers=headers, json={"nonce": str(uuid4()), "text": "Вопрос"})
    ).status_code == 200
    other = await new_person(client, "au", "other@example.org")
    assert (await register(client, other, "other@example.org")).status_code == 200
    await action(client, other, "approve")
    assert (await client.get(portal + "/files/" + f)).status_code == 404
    assert (await action(client, other, "accept", reference=f)).status_code == 409


async def test_dedup_and_roles(client, admin):
    r = await new_person(client)
    assert (
        await client.post(staff, json=dict(name="Другая Анна", kind="au", email="ANNA@example.org", origin="СРО"))
    ).status_code == 409
    assert (await client.get(staff)).json()["total"] == 1
    assert (await action(client, r, "reissue")).status_code == 200
    assert (await register(client, r)).status_code == 400
    admin.role = "partner"
    assert (await client.get(staff)).status_code == 403
    assert (await client.get(staff + "/" + r["id"])).status_code == 403
    admin.role = "admin"
    admin.id = uuid4()
    assert (await client.get(staff)).json()["total"] == 0
    assert (await client.get(staff + "/" + r["id"])).status_code == 404


inbox = "/api/v1/admin/client-chats"


async def test_client_inbox_scope_history_and_personal_reads(client, admin, db_session, monkeypatch):
    from unittest.mock import AsyncMock

    from app.models.client import Client
    from app.models.partner import Partner

    monkeypatch.setattr("app.api.individuals.notify", AsyncMock())
    owner = User(email="firm@example.org", role="partner", hashed_password="unused", id=uuid4())
    other = User(email="colleague@example.org", role="admin", hashed_password="unused", id=uuid4())
    firm = Partner(
        id=uuid4(), user_id=owner.id, company_name="Пример", director_name="Тест", inn="0000000000", phone="0"
    )
    case = Client(id=uuid4(), partner_id=firm.id, type="au", full_name="Анна Клиент", case_number="А00-123/2026")
    db_session.add_all([owner, other, firm, case])
    await db_session.commit()
    r = (
        await client.post(
            staff,
            json=dict(
                name=case.full_name, kind="au", email=credentials["email"], origin="Источник", client_id=str(case.id)
            ),
        )
    ).json()
    thread = inbox + "/" + r["id"]
    assert (await client.get(inbox)).json() == []
    await register(client, r)
    assert (await client.get(thread + "/messages")).status_code == 404
    await action(client, r, "approve")
    await action(client, r, "note", text="Скрытая заметка")
    assert (await client.get(thread + "/messages")).json()["items"] == []
    for text in ("Первое", "Второе"):
        response = await client.post(portal + "/message", headers=headers, json={"text": text, "nonce": str(uuid4())})
        assert response.status_code == 200
    data = (await client.get(inbox + "?partner=" + str(firm.id))).json()
    assert len(data) == 1 and data[0]["partner"] == "Пример" and data[0]["case_number"] == case.case_number
    assert data[0]["preview"] == "Второе" and data[0]["unread"] == 2 and not data[0]["staff"]
    assert (await client.get(inbox + "?partner=" + str(uuid4()))).json() == []
    assert (await client.get(inbox + "?client=" + str(case.id))).json() == data
    assert (await client.get(inbox + "/counts")).json()["clients"] == 2
    first, last = (await client.get(thread + "/messages")).json()["items"]
    assert (await client.get(thread + "/messages?before=" + last["id"])).json()["items"] == [first]
    for entry, n in ((first, 1), (last, 0), (first, 0)):
        assert (await client.put(thread + "/read/" + entry["id"])).status_code == 200
        assert (await client.get(inbox + "/counts")).json()["clients"] == n
    assert not (await client.get(inbox)).json()[0]["staff"]
    await action(client, r, "message", text="Ответ")
    assert (await client.get(inbox)).json()[0]["staff"]
    assert (await client.get(portal + "/me")).json()["events"][0]["text"] == "Ответ"
    app.dependency_overrides[get_current_user] = lambda: other
    assert (await client.get(inbox)).json() == []
    assert (await client.get(inbox + "/counts")).json()["clients"] == 0
    assert (await client.get(thread + "/messages")).status_code == 404
    assert (await client.put(thread + "/read/" + last["id"])).status_code == 404
    other.can_verify_clients = True
    assert (await client.get(inbox)).json()[0]["unread"] == 2
    app.dependency_overrides[get_current_user] = lambda: owner
    for path in [inbox, inbox + "/counts", thread + "/messages", staff + "/" + r["id"]]:
        assert (await client.get(path)).status_code == 403
    assert (await client.put(thread + "/read/" + last["id"])).status_code == 403
    assert (await action(client, r, "message", text="Нет доступа")).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: admin
    await action(client, r, "revoke")
    assert (await client.get(inbox)).json() == []
    assert (await client.get(thread + "/messages")).status_code == 404


async def test_private_client_attachments_and_push(client, admin, db_session, monkeypatch):
    import json
    from datetime import UTC, datetime
    from unittest.mock import AsyncMock, Mock

    from sqlalchemy import select

    from app.config import settings
    from app.models.individual import IndividualDelivery
    from app.models.team import Device
    from app.services.team_push import deliver_client

    monkeypatch.setattr("app.api.individuals.notify", AsyncMock())
    monkeypatch.setattr(settings, "TEAM_ENABLED", True)
    monkeypatch.setattr(settings, "TEAM_PUSH_PUBLIC", "test")
    monkeypatch.setattr(s3_service, "upload_file_async", AsyncMock(return_value="secret-key"))
    monkeypatch.setattr(s3_service, "download_file_async", AsyncMock(return_value=b"%PDF-1.4 hello"))
    db_session.add(Device(id=uuid4(), user_id=admin.id, endpoint="https://example.org/test", keys={}, preview=True))
    await db_session.commit()
    r = await new_person(client)
    await register(client, r)
    await action(client, r, "approve")
    thread = inbox + "/" + r["id"]
    files = {"file": ("private.pdf", b"%PDF-1.4 hello")}
    assert (await client.post(portal + "/files", headers=headers, files=files)).status_code == 200
    assert (await client.get(thread + "/messages")).json()["items"] == []
    sender = Mock()
    for mode in ("send", "read", "revoke"):
        assert (await client.post(portal + "/files?chat=true", headers=headers, files=files)).status_code == 200
        response = await client.get(thread + "/messages")
        assert "secret-key" not in response.text
        entry = response.json()["items"][-1]
        assert entry["kind"] == "chat_file"
        assert (await client.get(staff + "/" + r["id"] + "/files/" + entry["id"])).content == b"%PDF-1.4 hello"
        if mode == "read":
            await client.put(thread + "/read/" + entry["id"])
        if mode == "revoke":
            await action(client, r, "revoke")
        job = await db_session.scalar(select(IndividualDelivery))
        job.due = datetime.now(UTC)
        await db_session.commit()
        assert await deliver_client(db_session, sender)
        await db_session.commit()
        assert sender.call_count == 1
        data = json.loads(sender.call_args.kwargs["data"])
        assert data["person"] == r["id"] and data["user"] == str(admin.id)
        assert "private.pdf" not in str(data) and "Анна" not in str(data)
