"""Фикстуры для тестов чата."""

from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient

from app.core.security import hash_password
from app.models.partner import Partner
from app.models.user import User
from tests.conftest import async_session_test


@pytest.fixture
async def partner_user():
    """Создаёт партнёра + пользователя в тестовой БД."""
    async with async_session_test() as session:
        user = User(
            email="chat_partner@test.com",
            hashed_password=hash_password("password123"),
            role="partner",
            is_active=True,
        )
        session.add(user)
        await session.flush()

        partner = Partner(
            user_id=user.id,
            company_name="Chat Co",
            director_name="Иванов Иван",
            inn="7701234567",
            phone="+71234567890",
            status="active",
        )
        session.add(partner)
        await session.commit()
        await session.refresh(user)
        await session.refresh(partner)
    return user, partner


@pytest.fixture
async def partner_user2():
    """Второй партнёр для тестов изоляции."""
    async with async_session_test() as session:
        user = User(
            email="chat_partner2@test.com",
            hashed_password=hash_password("password123"),
            role="partner",
            is_active=True,
        )
        session.add(user)
        await session.flush()

        partner = Partner(
            user_id=user.id,
            company_name="Other Co",
            director_name="Петров Пётр",
            inn="7707654321",
            phone="+79876543210",
            status="active",
        )
        session.add(partner)
        await session.commit()
        await session.refresh(user)
        await session.refresh(partner)
    return user, partner


@pytest.fixture
async def admin_user():
    """Создаёт админа в тестовой БД."""
    async with async_session_test() as session:
        user = User(
            email="chat_admin@test.com",
            full_name="Админ Тестовый",
            hashed_password=hash_password("admin123"),
            role="admin",
            is_active=True,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
    return user


@pytest.fixture
async def second_admin_user():
    """Второй админ без закреплённых партнёров — для тестов изоляции чатов."""
    async with async_session_test() as session:
        user = User(
            email="chat_admin2@test.com",
            full_name="Второй Админ",
            hashed_password=hash_password("admin123"),
            role="admin",
            is_active=True,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
    return user


@pytest.fixture
async def superadmin_user():
    """Суперадмин: видит все чаты, включая техподдержку и незакреплённых."""
    async with async_session_test() as session:
        user = User(
            email="chat_superadmin@test.com",
            full_name="Суперадмин Тестовый",
            hashed_password=hash_password("admin123"),
            role="super_admin",
            is_active=True,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
    return user


async def login_user(client: AsyncClient, email: str, password: str) -> str:
    """Логинит пользователя и возвращает access_token."""
    with patch("app.services.auth_service.redis_client", new_callable=AsyncMock) as mock_redis:
        mock_redis.setex = AsyncMock()
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": password},
        )
        assert resp.status_code == 200, f"Login failed: {resp.text}"
        return resp.json()["access_token"]


@pytest.fixture
async def partner_token(client: AsyncClient, partner_user):
    """Access-token партнёра."""
    return await login_user(client, "chat_partner@test.com", "password123")


@pytest.fixture
async def partner_token2(client: AsyncClient, partner_user2):
    """Access-token второго партнёра."""
    return await login_user(client, "chat_partner2@test.com", "password123")


@pytest.fixture
async def admin_token(client: AsyncClient, admin_user):
    """Access-token админа."""
    return await login_user(client, "chat_admin@test.com", "admin123")


@pytest.fixture
async def second_admin_token(client: AsyncClient, second_admin_user):
    """Access-token второго админа без закреплённых партнёров."""
    return await login_user(client, "chat_admin2@test.com", "admin123")


@pytest.fixture
async def superadmin_token(client: AsyncClient, superadmin_user):
    """Access-token суперадмина."""
    return await login_user(client, "chat_superadmin@test.com", "admin123")


async def assign_partner_manager(partner_id, manager_id) -> None:
    """Закрепить партнёра за администратором — как это делает суперадмин в UI."""
    import uuid

    async with async_session_test() as session:
        partner = await session.get(Partner, uuid.UUID(str(partner_id)))
        partner.manager_user_id = uuid.UUID(str(manager_id))
        await session.commit()


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def partner_with_rooms(client: AsyncClient, partner_token, partner_user, admin_user):
    """Гарантирует что комнаты партнёра созданы и партнёр закреплён за админом."""
    await client.get("/api/v1/chat/rooms", headers=auth(partner_token))
    await assign_partner_manager(partner_user[1].id, admin_user.id)
    return partner_token


@pytest.fixture
async def partner2_with_rooms(client: AsyncClient, partner_token2, partner_user2, admin_user):
    """Гарантирует что комнаты второго партнёра созданы и он закреплён за админом."""
    await client.get("/api/v1/chat/rooms", headers=auth(partner_token2))
    await assign_partner_manager(partner_user2[1].id, admin_user.id)
    return partner_token2
