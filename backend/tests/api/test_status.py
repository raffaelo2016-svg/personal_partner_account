from unittest.mock import AsyncMock, patch

from httpx import AsyncClient

from app.core.security import hash_password


async def _setup_partner_with_client(client: AsyncClient, setup_db):
    from app.models.client import Client
    from app.models.partner import Partner
    from app.models.user import User
    from tests.conftest import async_session_test

    async with async_session_test() as session:
        user = User(
            email="status_partner@test.com",
            hashed_password=hash_password("password123"),
            role="partner",
            is_active=True,
        )
        session.add(user)
        await session.flush()
        partner = Partner(
            user_id=user.id,
            company_name="Test Co",
            director_name="Dir",
            inn="7701234567",
            phone="+71234567890",
            status="active",
        )
        session.add(partner)
        await session.flush()
        cl = Client(partner_id=partner.id, type="before_court", status="documents_collection", full_name="Test Client")
        session.add(cl)
        await session.commit()
        client_id = str(cl.id)

    with patch("app.services.auth_service.redis_client", new_callable=AsyncMock) as mock_redis:
        mock_redis.setex = AsyncMock()
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "status_partner@test.com", "password": "password123"},
        )
        token = resp.json()["access_token"]

    return token, client_id


async def _set_status(client_id: str, status: str) -> None:
    """Поставить статус напрямую в БД, чтобы не строить всю цепочку переходов."""
    from app.models.client import Client
    from tests.conftest import async_session_test

    async with async_session_test() as session:
        obj = await session.get(Client, client_id)
        obj.status = status
        await session.commit()


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


class TestStatusMachine:
    async def test_valid_transition(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "documents_formation"},
            headers=auth(token),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "documents_formation"

    async def test_sequence_is_not_enforced(self, client: AsyncClient, setup_db):
        """Последовательность не обязательна: можно сразу поставить любой статус."""
        token, client_id = await _setup_partner_with_client(client, setup_db)
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "auction", "comment": "торги начались раньше"},
            headers=auth(token),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "auction"

    async def test_chain_transitions(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        transitions = ["documents_formation", "sent_to_court", "case_number_assigned", "waiting_hearing"]
        for status in transitions:
            resp = await client.post(
                f"/api/v1/clients/{client_id}/status",
                json={"status": status},
                headers=auth(token),
            )
            assert resp.status_code == 200
            assert resp.json()["status"] == status

    async def test_legacy_status_code_is_normalized(self, client: AsyncClient, setup_db):
        """Старый код клиента (realization) приводится к новому (auction)."""
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "realization")
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "completed"},
            headers=auth(token),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "completed"

    async def test_status_history(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "documents_formation", "comment": "Starting docs"},
            headers=auth(token),
        )
        resp = await client.get(f"/api/v1/clients/{client_id}/status-history", headers=auth(token))
        assert resp.status_code == 200
        history = resp.json()
        assert len(history) >= 1
        assert history[0]["from_status"] == "documents_collection"
        assert history[0]["to_status"] == "documents_formation"
        assert history[0]["comment"] == "Starting docs"

    async def test_transition_with_comment(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "documents_formation", "comment": "Документы получены"},
            headers=auth(token),
        )
        assert resp.status_code == 200


class TestRequiredComment:
    """Обязательный комментарий: причина прекращения и требования суда."""

    async def test_proceedings_terminated_requires_comment(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "case_number_assigned")
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "proceedings_terminated"},
            headers=auth(token),
        )
        assert resp.status_code == 400
        assert resp.json()["detail"] == "Укажите причину прекращения"

    async def test_proceedings_terminated_with_comment(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "case_number_assigned")
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "proceedings_terminated", "comment": "Мировое с банком"},
            headers=auth(token),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "proceedings_terminated"

    async def test_application_returned_requires_comment(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "sent_to_court")
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "application_returned", "comment": "   "},
            headers=auth(token),
        )
        assert resp.status_code == 400
        assert resp.json()["detail"] == "Опишите требования суда"

    async def test_left_without_motion_requires_comment(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "case_number_assigned")
        resp = await client.post(
            f"/api/v1/clients/{client_id}/status",
            json={"status": "left_without_motion", "comment": ""},
            headers=auth(token),
        )
        assert resp.status_code == 400
        assert resp.json()["detail"] == "Опишите требования суда"


class TestProgress:
    """Прогресс отдаёт пять этапов, форма ответа прежняя."""

    async def test_progress_has_five_stages(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        resp = await client.get(f"/api/v1/clients/{client_id}/progress", headers=auth(token))
        assert resp.status_code == 200
        body = resp.json()
        assert set(body) == {"overall_percent", "current_status", "stages"}
        assert len(body["stages"]) == 5
        assert [stage["id"] for stage in body["stages"]] == [1, 2, 3, 4, 5]
        assert [stage["title"] for stage in body["stages"]] == [
            "До суда",
            "В суде",
            "Реструктуризация",
            "Реализация",
            "Завершено",
        ]
        assert body["stages"][0]["status"] == "in_progress"
        assert body["overall_percent"] == 0

    async def test_progress_completed_is_hundred(self, client: AsyncClient, setup_db):
        token, client_id = await _setup_partner_with_client(client, setup_db)
        await _set_status(client_id, "completed")
        resp = await client.get(f"/api/v1/clients/{client_id}/progress", headers=auth(token))
        assert resp.status_code == 200
        body = resp.json()
        assert body["overall_percent"] == 100
        assert all(stage["status"] == "completed" for stage in body["stages"])
