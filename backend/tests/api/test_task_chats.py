"""Список «Чаты задач» для админки: только задачи с перепиской."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient

from app.core.security import hash_password


async def _login(client: AsyncClient, email: str, password: str) -> str:
    with patch("app.services.auth_service.redis_client", new_callable=AsyncMock) as mock_redis:
        mock_redis.setex = AsyncMock()
        resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def people(client: AsyncClient, setup_db):
    """Два администратора, партнёры и задачи с перепиской и без."""
    from app.models.partner import Partner
    from app.models.task import Task
    from app.models.task_workspace import TaskMessage
    from app.models.user import User
    from tests.conftest import async_session_test

    async with async_session_test() as session:
        admin = User(
            email="chats-admin@test.com",
            hashed_password=hash_password("password123"),
            role="admin",
            full_name="Админ Своих",
            is_active=True,
        )
        other_admin = User(
            email="chats-other@test.com",
            hashed_password=hash_password("password123"),
            role="admin",
            full_name="Админ Чужих",
            is_active=True,
        )
        partner_user = User(
            email="chats-partner@test.com",
            hashed_password=hash_password("password123"),
            role="partner",
            full_name="Партнёр",
            is_active=True,
        )
        other_partner_user = User(
            email="chats-other-partner@test.com",
            hashed_password=hash_password("password123"),
            role="partner",
            full_name="Чужой партнёр",
            is_active=True,
        )
        session.add_all([admin, other_admin, partner_user, other_partner_user])
        await session.flush()

        own_partner = Partner(
            user_id=partner_user.id,
            manager_user_id=admin.id,
            company_name="Своя компания",
            director_name="Иванов",
            inn="7701234567",
            phone="+71234567890",
            status="active",
        )
        other_partner = Partner(
            user_id=other_partner_user.id,
            manager_user_id=other_admin.id,
            company_name="Чужая компания",
            director_name="Петров",
            inn="7701234568",
            phone="+71234567891",
            status="active",
        )
        session.add_all([own_partner, other_partner])
        await session.flush()

        now = datetime.now(UTC).replace(microsecond=0)
        silent = Task(
            partner_id=own_partner.id,
            title="Молчаливая задача",
            status="pending",
            assigned_to="partner",
            created_by=admin.id,
        )
        discussed = Task(
            partner_id=own_partner.id,
            title="Задача с перепиской",
            status="in_progress",
            assigned_to="partner",
            created_by=admin.id,
        )
        fresh = Task(
            partner_id=own_partner.id,
            title="Свежая переписка",
            status="pending",
            assigned_to="partner",
            created_by=admin.id,
        )
        foreign = Task(
            partner_id=other_partner.id,
            title="Чужая переписка",
            status="pending",
            assigned_to="partner",
            created_by=other_admin.id,
        )
        session.add_all([silent, discussed, fresh, foreign])
        await session.flush()

        session.add_all(
            [
                TaskMessage(
                    task_id=discussed.id,
                    author_id=partner_user.id,
                    text="Старый вопрос",
                    created_at=now - timedelta(hours=3),
                ),
                TaskMessage(
                    task_id=fresh.id,
                    author_id=partner_user.id,
                    text="Свежий вопрос",
                    created_at=now - timedelta(hours=1),
                ),
                TaskMessage(task_id=foreign.id, author_id=other_admin.id, text="Чужая переписка", created_at=now),
            ]
        )
        await session.commit()

        return {
            "admin_token": await _login(client, "chats-admin@test.com", "password123"),
            "partner_token": await _login(client, "chats-partner@test.com", "password123"),
            "task_ids": {
                "silent": str(silent.id),
                "discussed": str(discussed.id),
                "fresh": str(fresh.id),
                "foreign": str(foreign.id),
            },
        }


class TestTaskChats:
    async def test_only_tasks_with_messages_newest_first(self, client: AsyncClient, people):
        resp = await client.get("/api/v1/tasks/task-chats", headers=auth(people["admin_token"]))
        assert resp.status_code == 200, resp.text
        chats = resp.json()

        titles = [chat["title"] for chat in chats]
        assert titles == ["Свежая переписка", "Задача с перепиской"]
        assert "Молчаливая задача" not in titles
        assert "Чужая переписка" not in titles

        freshest = chats[0]
        assert freshest["task_id"] == people["task_ids"]["fresh"]
        assert freshest["last_message"] == "Свежий вопрос"
        assert freshest["partner_name"] == "Своя компания"
        assert freshest["unread_count"] == 1
        assert freshest["last_message_is_mine"] is False

    async def test_search_by_task_title(self, client: AsyncClient, people):
        resp = await client.get(
            "/api/v1/tasks/task-chats",
            params={"search": "Свежая"},
            headers=auth(people["admin_token"]),
        )
        assert resp.status_code == 200, resp.text
        chats = resp.json()
        assert [chat["title"] for chat in chats] == ["Свежая переписка"]

    async def test_search_by_partner_name(self, client: AsyncClient, people):
        resp = await client.get(
            "/api/v1/tasks/task-chats",
            params={"search": "Своя"},
            headers=auth(people["admin_token"]),
        )
        assert resp.status_code == 200, resp.text
        assert len(resp.json()) == 2

    async def test_forbidden_for_partner(self, client: AsyncClient, people):
        resp = await client.get("/api/v1/tasks/task-chats", headers=auth(people["partner_token"]))
        assert resp.status_code == 403

    async def test_reading_a_task_clears_its_unread_counter(self, client: AsyncClient, people):
        task_id = people["task_ids"]["fresh"]
        messages = await client.get(
            f"/api/v1/tasks/{task_id}/messages",
            headers=auth(people["admin_token"]),
        )
        assert messages.status_code == 200, messages.text

        chats = (await client.get("/api/v1/tasks/task-chats", headers=auth(people["admin_token"]))).json()
        fresh = next(chat for chat in chats if chat["task_id"] == task_id)
        assert fresh["unread_count"] == 0
