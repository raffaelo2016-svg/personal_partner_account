"""Ручная проверка клиентов: права, отметки, фильтры и выгрузка."""

import zipfile
from io import BytesIO

import pytest
from httpx import AsyncClient

from app.core.security import hash_password
from app.models.user import User
from tests.api_integration.conftest import auth, create_client
from tests.conftest import async_session_test

PASSWORD = "Password1234"


def _xlsx_text(content: bytes) -> str:
    with zipfile.ZipFile(BytesIO(content)) as archive:
        return "".join(
            archive.read(name).decode("utf-8", "ignore") for name in archive.namelist() if name.endswith(".xml")
        )


async def _make_user(*, email: str, role: str, can_verify: bool = False) -> User:
    async with async_session_test() as session:
        user = User(
            email=email,
            hashed_password=hash_password(PASSWORD),
            role=role,
            is_active=True,
            can_verify_clients=can_verify,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        return user


async def _login(client: AsyncClient, email: str) -> str:
    response = await client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": PASSWORD},
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


@pytest.fixture
async def super_admin():
    return await _make_user(email="verif_super@test.com", role="super_admin")


@pytest.fixture
async def super_admin_token(client, super_admin):
    return await _login(client, super_admin.email)


@pytest.fixture
async def verifier():
    return await _make_user(email="verif_admin@test.com", role="admin", can_verify=True)


@pytest.fixture
async def verifier_token(client, verifier):
    return await _login(client, verifier.email)


@pytest.fixture
async def plain_admin():
    return await _make_user(email="verif_plain@test.com", role="admin")


@pytest.fixture
async def plain_admin_token(client, plain_admin):
    return await _login(client, plain_admin.email)


class TestClientVerification:
    async def test_summary_respects_preparation_filter(
        self,
        client: AsyncClient,
        verifier_token,
        partner_token,
    ):
        prefix = "Подготовка к проверке:"

        async def _create(name: str, mode: str, client_type: str = "before_court") -> dict:
            response = await client.post(
                "/api/v1/clients",
                json={
                    "type": client_type,
                    "full_name": f"{prefix} {name}",
                    "document_preparation_mode": mode,
                },
                headers=auth(partner_token),
            )
            assert response.status_code == 201, response.text
            return response.json()

        uritech = await _create("Юритех", "uritech")
        await _create("Партнёр", "partner")
        await _create("В суде", "uritech", "in_court")

        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{uritech['id']}",
            json={"checked": True},
            headers=auth(verifier_token),
        )
        assert marked.status_code == 200

        uritech_summary = await client.get(
            "/api/v1/admin/client-verifications/summary",
            params={"search": prefix, "document_preparation_mode": "uritech"},
            headers=auth(verifier_token),
        )
        assert uritech_summary.status_code == 200
        assert uritech_summary.json() == {"total": 1, "checked": 1, "unchecked": 0}

        partner_summary = await client.get(
            "/api/v1/admin/client-verifications/summary",
            params={"search": prefix, "document_preparation_mode": "partner"},
            headers=auth(verifier_token),
        )
        assert partner_summary.status_code == 200
        assert partner_summary.json() == {"total": 1, "checked": 0, "unchecked": 1}

    async def test_plain_admin_has_no_access(
        self,
        client: AsyncClient,
        plain_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token, full_name="Без доступа")

        response = await client.get(
            "/api/v1/admin/client-verifications/queue",
            headers=auth(plain_admin_token),
        )
        assert response.status_code == 403

        response = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": True},
            headers=auth(plain_admin_token),
        )
        assert response.status_code == 403

        response = await client.get(
            "/api/v1/admin/client-verifications/summary",
            headers=auth(plain_admin_token),
        )
        assert response.status_code == 403

        response = await client.get(
            f"/api/v1/admin/clients/{created['id']}",
            headers=auth(plain_admin_token),
        )
        assert response.status_code == 200
        assert response.json()["verification"] is None

    async def test_plain_admin_cannot_grant_self(
        self,
        client: AsyncClient,
        plain_admin,
        plain_admin_token,
    ):
        response = await client.patch(
            f"/api/v1/admin/users/{plain_admin.id}",
            json={"can_verify_clients": True},
            headers=auth(plain_admin_token),
        )
        assert response.status_code == 403

    async def test_partner_has_no_access(self, client: AsyncClient, partner_token):
        response = await client.get(
            "/api/v1/admin/client-verifications/queue",
            headers=auth(partner_token),
        )
        assert response.status_code == 403

    async def test_super_admin_grants_and_revokes_access(
        self,
        client: AsyncClient,
        super_admin_token,
        plain_admin,
        plain_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token, full_name="Доступ выдан")

        granted = await client.patch(
            f"/api/v1/admin/users/{plain_admin.id}",
            json={"can_verify_clients": True},
            headers=auth(super_admin_token),
        )
        assert granted.status_code == 200, granted.text
        assert granted.json()["can_verify_clients"] is True

        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": True, "comment": "Проверено после выдачи доступа"},
            headers=auth(plain_admin_token),
        )
        assert marked.status_code == 200, marked.text
        assert marked.json()["verification"]["comment"] == "Проверено после выдачи доступа"

        revoked = await client.patch(
            f"/api/v1/admin/users/{plain_admin.id}",
            json={"can_verify_clients": False},
            headers=auth(super_admin_token),
        )
        assert revoked.status_code == 200
        assert revoked.json()["can_verify_clients"] is False

        denied = await client.get(
            "/api/v1/admin/client-verifications/queue",
            headers=auth(plain_admin_token),
        )
        assert denied.status_code == 403

    async def test_check_and_uncheck_does_not_touch_updated_at(
        self,
        client: AsyncClient,
        verifier_token,
        partner_token,
    ):
        created = await create_client(client, partner_token, full_name="Проверяемый клиент")
        before = await client.get(
            f"/api/v1/admin/clients/{created['id']}",
            headers=auth(verifier_token),
        )
        assert before.status_code == 200
        assert before.json()["verification"] is None
        updated_at_before = before.json()["updated_at"]

        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": True, "comment": "Статус и дело совпадают"},
            headers=auth(verifier_token),
        )
        assert marked.status_code == 200, marked.text
        payload = marked.json()
        assert payload["verification"]["comment"] == "Статус и дело совпадают"
        assert payload["verification"]["checked_by_name"]
        checked_at = payload["verification"]["checked_at"]

        after = await client.get(
            f"/api/v1/admin/clients/{created['id']}",
            headers=auth(verifier_token),
        )
        assert after.status_code == 200
        assert after.json()["updated_at"] == updated_at_before
        assert after.json()["verification"]["checked_at"] == checked_at

        edited = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": True, "comment": "Комментарий уточнён"},
            headers=auth(verifier_token),
        )
        assert edited.status_code == 200
        assert edited.json()["verification"]["checked_at"] == checked_at
        assert edited.json()["verification"]["comment"] == "Комментарий уточнён"

        unchecked = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": False},
            headers=auth(verifier_token),
        )
        assert unchecked.status_code == 200
        assert unchecked.json()["verification"] is None

        final = await client.get(
            f"/api/v1/admin/clients/{created['id']}",
            headers=auth(verifier_token),
        )
        assert final.json()["updated_at"] == updated_at_before

    async def test_list_filter_and_summary(
        self,
        client: AsyncClient,
        verifier_token,
        partner_token,
    ):
        first = await create_client(client, partner_token, full_name="Первый Проверенный")
        second = await create_client(client, partner_token, full_name="Второй Непроверенный")

        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{first['id']}",
            json={"checked": True},
            headers=auth(verifier_token),
        )
        assert marked.status_code == 200

        summary = await client.get(
            "/api/v1/admin/client-verifications/summary",
            headers=auth(verifier_token),
        )
        assert summary.status_code == 200
        assert summary.json() == {"total": 2, "checked": 1, "unchecked": 1}

        filtered_summary = await client.get(
            "/api/v1/admin/client-verifications/summary",
            params={"search": "Первый"},
            headers=auth(verifier_token),
        )
        assert filtered_summary.status_code == 200
        assert filtered_summary.json() == {"total": 1, "checked": 1, "unchecked": 0}

        checked_list = await client.get(
            "/api/v1/admin/clients",
            params={"verification": "checked"},
            headers=auth(verifier_token),
        )
        assert checked_list.status_code == 200
        assert [item["full_name"] for item in checked_list.json()["items"]] == [first["full_name"]]
        assert checked_list.json()["items"][0]["verification"]["checked_at"]

        unchecked_list = await client.get(
            "/api/v1/admin/clients",
            params={"verification": "unchecked"},
            headers=auth(verifier_token),
        )
        assert unchecked_list.status_code == 200
        assert [item["full_name"] for item in unchecked_list.json()["items"]] == [second["full_name"]]

    async def test_queue_filters_by_client_and_status(
        self,
        client: AsyncClient,
        verifier_token,
        admin_token,
        partner_token,
    ):
        alpha = await create_client(client, partner_token, full_name="Альфа Клиент")
        beta = await create_client(client, partner_token, full_name="Бета Клиент")
        updated = await client.put(
            f"/api/v1/admin/clients/{beta['id']}",
            json={"status": "documents_formation"},
            headers=auth(admin_token),
        )
        assert updated.status_code == 200

        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{alpha['id']}",
            json={"checked": True},
            headers=auth(verifier_token),
        )
        assert marked.status_code == 200

        by_client = await client.get(
            "/api/v1/admin/client-verifications/queue",
            params={"search": "Бета"},
            headers=auth(verifier_token),
        )
        assert by_client.status_code == 200
        body = by_client.json()
        assert body["total"] == 1
        assert body["checked"] == 0
        assert body["unchecked"] == 1
        assert [item["full_name"] for item in body["items"]] == ["Бета Клиент"]

        by_status = await client.get(
            "/api/v1/admin/client-verifications/queue",
            params={"status": "documents_formation"},
            headers=auth(verifier_token),
        )
        assert by_status.status_code == 200
        assert [item["id"] for item in by_status.json()["items"]] == [beta["id"]]

        all_queue = await client.get(
            "/api/v1/admin/client-verifications/queue",
            headers=auth(verifier_token),
        )
        assert all_queue.status_code == 200
        assert all_queue.json()["total"] == 2
        assert all_queue.json()["checked"] == 1
        assert all_queue.json()["unchecked"] == 1
        assert [item["id"] for item in all_queue.json()["items"]] == [beta["id"]]

    async def test_export_columns_depend_on_permission(
        self,
        client: AsyncClient,
        verifier_token,
        plain_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token, full_name="Клиент для Excel")
        marked = await client.patch(
            f"/api/v1/admin/client-verifications/{created['id']}",
            json={"checked": True, "comment": "Есть замечание"},
            headers=auth(verifier_token),
        )
        assert marked.status_code == 200

        verifier_export = await client.get(
            "/api/v1/admin/clients/export",
            headers=auth(verifier_token),
        )
        assert verifier_export.status_code == 200
        verifier_text = _xlsx_text(verifier_export.content)
        assert "Проверен" in verifier_text
        assert "Комментарий" in verifier_text

        plain_export = await client.get(
            "/api/v1/admin/clients/export",
            headers=auth(plain_admin_token),
        )
        assert plain_export.status_code == 200
        plain_text = _xlsx_text(plain_export.content)
        assert "Проверен" not in plain_text
        assert "Комментарий" not in plain_text
