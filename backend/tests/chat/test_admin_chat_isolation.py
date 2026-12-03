"""Изоляция чатов по ответственному.

Обычный администратор видит только admin-чаты партнёров, закреплённых
за ним. Техподдержка и чаты незакреплённых партнёров доступны только
суперадмину.
"""

from httpx import AsyncClient

from tests.chat.conftest import auth


async def _rooms(client: AsyncClient, token: str, room_type: str = "admin") -> list[dict]:
    resp = await client.get(
        "/api/v1/admin/chat/rooms",
        params={"room_type": room_type},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


class TestRoomListIsolation:
    async def test_admin_without_partners_sees_nothing(
        self, client: AsyncClient, second_admin_token, partner_with_rooms
    ):
        """Чужие чаты в список не попадают: за вторым админом никого не закрепили."""
        assert await _rooms(client, second_admin_token) == []

    async def test_admin_sees_only_assigned_partner(
        self, client: AsyncClient, admin_token, second_admin_token, partner_with_rooms, partner_token2
    ):
        """Свой чат виден, чат незакреплённого партнёра — нет."""
        await client.get("/api/v1/chat/rooms", headers=auth(partner_token2))

        rooms = await _rooms(client, admin_token)
        names = {room["partner_name"] for room in rooms}
        assert "Chat Co" in names
        assert "Other Co" not in names
        assert all(room["type"] == "admin" for room in rooms)

        other_rooms = await _rooms(client, second_admin_token)
        assert other_rooms == []

    async def test_superadmin_sees_all_and_responsible(
        self, client: AsyncClient, superadmin_token, partner_with_rooms, partner_token2
    ):
        """Суперадмин видит все admin-чаты и подпись ответственного."""
        await client.get("/api/v1/chat/rooms", headers=auth(partner_token2))

        rooms = await _rooms(client, superadmin_token)
        names = {room["partner_name"] for room in rooms}
        assert {"Chat Co", "Other Co"} <= names

        assigned = next(room for room in rooms if room["partner_name"] == "Chat Co")
        assert assigned["manager_name"] == "Админ Тестовый"
        unassigned = next(room for room in rooms if room["partner_name"] == "Other Co")
        assert unassigned["manager_name"] is None

    async def test_tech_support_hidden_from_regular_admin(
        self, client: AsyncClient, admin_token, superadmin_token, partner_with_rooms
    ):
        """Техподдержка — только у суперадмина."""
        assert await _rooms(client, admin_token, "tech_support") == []
        assert len(await _rooms(client, superadmin_token, "tech_support")) == 1


class TestRoomAccessIsolation:
    async def _own_room(self, client: AsyncClient, token: str) -> dict:
        rooms = await _rooms(client, token)
        assert rooms
        return rooms[0]

    async def test_foreign_room_messages_forbidden(
        self, client: AsyncClient, second_admin_token, partner_with_rooms, admin_token
    ):
        room = await self._own_room(client, admin_token)
        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{room['id']}/messages",
            headers=auth(second_admin_token),
        )
        assert resp.status_code == 403

    async def test_foreign_room_post_forbidden(
        self, client: AsyncClient, second_admin_token, partner_with_rooms, admin_token
    ):
        room = await self._own_room(client, admin_token)
        resp = await client.post(
            f"/api/v1/admin/chat/rooms/{room['id']}/messages",
            json={"text": "Чужой ответ"},
            headers=auth(second_admin_token),
        )
        assert resp.status_code == 403

    async def test_foreign_room_delete_forbidden(
        self, client: AsyncClient, second_admin_token, partner_with_rooms, admin_token
    ):
        room = await self._own_room(client, admin_token)
        sent = await client.post(
            f"/api/v1/admin/chat/rooms/{room['id']}/messages",
            json={"text": "Сообщение"},
            headers=auth(admin_token),
        )
        assert sent.status_code == 201

        resp = await client.delete(
            f"/api/v1/admin/chat/rooms/{room['id']}/messages/{sent.json()['id']}",
            headers=auth(second_admin_token),
        )
        assert resp.status_code == 403

    async def test_tech_support_forbidden_for_regular_admin(self, client: AsyncClient, admin_token, partner_with_rooms):
        partner_rooms = (await client.get("/api/v1/chat/rooms", headers=auth(partner_with_rooms))).json()
        support_room = next(room for room in partner_rooms if room["type"] == "tech_support")

        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{support_room['id']}/messages",
            headers=auth(admin_token),
        )
        assert resp.status_code == 403

    async def test_superadmin_can_open_tech_support(self, client: AsyncClient, superadmin_token, partner_with_rooms):
        partner_rooms = (await client.get("/api/v1/chat/rooms", headers=auth(partner_with_rooms))).json()
        support_room = next(room for room in partner_rooms if room["type"] == "tech_support")

        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{support_room['id']}/messages",
            headers=auth(superadmin_token),
        )
        assert resp.status_code == 200


class TestUnreadIsolation:
    async def test_foreign_admin_gets_no_unread(
        self, client: AsyncClient, second_admin_token, admin_token, partner_with_rooms
    ):
        """Сообщение партнёра не создаёт непрочитанное чужому админу."""
        room = (await _rooms(client, admin_token))[0]
        sent = await client.post(
            f"/api/v1/chat/rooms/{room['id']}/messages",
            json={"text": "Только ответственному"},
            headers=auth(partner_with_rooms),
        )
        assert sent.status_code == 201

        count = (await client.get("/api/v1/admin/chat/unread-count", headers=auth(second_admin_token))).json()
        assert count["unread_count"] == 0
