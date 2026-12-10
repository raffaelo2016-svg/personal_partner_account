"""Admin clients: get, update, фильтрация."""

import uuid

from httpx import AsyncClient
from sqlalchemy import update

from app.models.client import Client
from tests.api_integration.conftest import auth, create_client
from tests.conftest import async_session_test


class TestAdminClients:
    async def test_get_client_by_id(self, client: AsyncClient, admin_token, partner_token):
        c = await create_client(client, partner_token, full_name="Админ видит")
        resp = await client.get(f"/api/v1/admin/clients/{c['id']}", headers=auth(admin_token))
        assert resp.status_code == 200
        assert resp.json()["full_name"] == "Админ видит"

    async def test_update_client(self, client: AsyncClient, admin_token, partner_token):
        c = await create_client(client, partner_token)
        resp = await client.put(
            f"/api/v1/admin/clients/{c['id']}",
            json={"full_name": "Обновлено админом"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200
        assert resp.json()["full_name"] == "Обновлено админом"

    async def test_filter_by_partner_id(self, client: AsyncClient, admin_token, partner_token, partner):
        await create_client(client, partner_token, full_name="Фильтр по партнёру")
        resp = await client.get(
            "/api/v1/admin/clients",
            params={"partner_id": str(partner.id)},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200
        assert len(resp.json()["items"]) >= 1

    async def test_search(self, client: AsyncClient, admin_token, partner_token):
        await create_client(client, partner_token, full_name="УникальныйПоиск")
        resp = await client.get(
            "/api/v1/admin/clients",
            params={"search": "УникальныйПоиск"},
            headers=auth(admin_token),
        )
        assert len(resp.json()["items"]) >= 1

    async def test_partner_forbidden(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/admin/clients", headers=auth(partner_token))
        assert resp.status_code == 403


class TestSuperAdminClientCard:
    """Полная правка карточки клиента доступна только суперадминистратору."""

    async def test_superadmin_updates_any_client_card(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token, full_name="Старое ФИО")

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={
                "type": "in_court",
                "document_preparation_mode": "uritech",
                "full_name": "Новое ФИО",
                "date_of_birth": "1990-05-17",
                "phone": "+79005554433",
                "email": "client@example.com",
                "region": "Белгородская область",
                "arbitrage_court": "[А08] Арбитражный суд Белгородской области",
                "case_number": "А08-1234/2026",
                "passport_series": "1234",
                "passport_number": "567890",
                "passport_issue_date": "2010-06-01",
                "passport_issued_by": "ОВД Тестового района",
                "registration_address": "г. Тестовый, ул. Примерная, д. 1",
                "inn": "310000000001",
                "snils": "123-456-789 00",
            },
            headers=auth(super_admin_token),
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["full_name"] == "Новое ФИО"
        assert body["type"] == "in_court"
        assert body["phone"] == "+79005554433"
        assert body["passport_series"] == "1234"
        assert body["passport_number"] == "567890"
        assert body["case_number"] == "А08-1234/2026"
        assert body["inn"] == "310000000001"
        assert body["region"] == "Белгородская область"

    async def test_superadmin_can_clear_optional_field(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token)

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={"phone": None},
            headers=auth(super_admin_token),
        )

        assert response.status_code == 200, response.text
        assert response.json()["phone"] is None

    async def test_regular_admin_cannot_use_card_route(
        self,
        client: AsyncClient,
        admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token)

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={"full_name": "Правка обычным админом"},
            headers=auth(admin_token),
        )

        assert response.status_code == 403

    async def test_partner_cannot_use_card_route(
        self,
        client: AsyncClient,
        partner_token,
    ):
        created = await create_client(client, partner_token)

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={"full_name": "Правка партнёром"},
            headers=auth(partner_token),
        )

        assert response.status_code == 403

    async def test_empty_full_name_rejected(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token)

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={"full_name": "   "},
            headers=auth(super_admin_token),
        )

        assert response.status_code == 422

    async def test_null_type_rejected(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
    ):
        created = await create_client(client, partner_token)

        response = await client.put(
            f"/api/v1/admin/clients/{created['id']}/card",
            json={"type": None},
            headers=auth(super_admin_token),
        )

        assert response.status_code == 422


class TestAdminClientStageFilter:
    """Фильтр по этапу: этап раскладывается на статусы своего этапа."""

    async def test_filter_by_stage(self, client: AsyncClient, admin_token, partner_token):
        # Новый клиент создаётся в статусе documents_collection — это этап «До суда».
        created = await create_client(client, partner_token, full_name="Этап: до суда")

        before = await client.get(
            "/api/v1/admin/clients",
            params={"stage": "before_court"},
            headers=auth(admin_token),
        )
        assert before.status_code == 200
        assert created["id"] in {item["id"] for item in before.json()["items"]}

        completed = await client.get(
            "/api/v1/admin/clients",
            params={"stage": "completed"},
            headers=auth(admin_token),
        )
        assert completed.status_code == 200
        assert created["id"] not in {item["id"] for item in completed.json()["items"]}

    async def test_unknown_stage_is_rejected(self, client: AsyncClient, admin_token):
        resp = await client.get(
            "/api/v1/admin/clients",
            params={"stage": "after_court"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 400


class TestAdminClientCategoryFilter:
    """Режим списка: «В работе» без завершённых, «Завершённые» — только они."""

    async def _set_status(self, client_id: str, status: str) -> None:
        async with async_session_test() as session:
            await session.execute(update(Client).where(Client.id == uuid.UUID(client_id)).values(status=status))
            await session.commit()

    async def test_active_excludes_completed(self, client: AsyncClient, admin_token, partner_token):
        working = await create_client(client, partner_token, full_name="Категория: в работе")
        finished = await create_client(client, partner_token, full_name="Категория: завершённый")
        await self._set_status(finished["id"], "completed")

        active_resp = await client.get(
            "/api/v1/admin/clients",
            params={"category": "active", "search": "Категория:"},
            headers=auth(admin_token),
        )
        assert active_resp.status_code == 200
        active_ids = {item["id"] for item in active_resp.json()["items"]}
        assert working["id"] in active_ids
        assert finished["id"] not in active_ids

        completed_resp = await client.get(
            "/api/v1/admin/clients",
            params={"category": "completed", "search": "Категория:"},
            headers=auth(admin_token),
        )
        assert completed_resp.status_code == 200
        completed_ids = {item["id"] for item in completed_resp.json()["items"]}
        assert finished["id"] in completed_ids
        assert working["id"] not in completed_ids

    async def test_unknown_category_is_rejected(self, client: AsyncClient, admin_token):
        resp = await client.get(
            "/api/v1/admin/clients",
            params={"category": "archived"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 422
