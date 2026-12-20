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
