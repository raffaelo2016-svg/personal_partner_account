"""Поиск по переписке: текст сообщений и названия файлов."""

import uuid
from datetime import UTC, datetime

from httpx import AsyncClient

from app.models.chat import ChatMessage
from tests.chat.conftest import auth
from tests.conftest import async_session_test


async def _rooms(client: AsyncClient, token: str) -> dict[str, str]:
    resp = await client.get("/api/v1/chat/rooms", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return {room["type"]: room["id"] for room in resp.json()}


async def _partner_message(client: AsyncClient, token: str, room_id: str, text: str) -> dict:
    resp = await client.post(
        f"/api/v1/chat/rooms/{room_id}/messages",
        json={"text": text},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _admin_message(client: AsyncClient, token: str, room_id: str, text: str) -> dict:
    resp = await client.post(
        f"/api/v1/admin/chat/rooms/{room_id}/messages",
        json={"text": text},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _store_file_message(
    room_id: str,
    *,
    filename: str,
    text: str = "Документ",
    deleted: bool = False,
) -> str:
    """Кладёт в комнату сообщение с файлом напрямую в БД (S3 в тестах нет)."""
    async with async_session_test() as session:
        message = ChatMessage(
            room_id=uuid.UUID(room_id),
            sender_type="admin",
            text=text,
            attachment_s3_key=f"uploads/{uuid.uuid4()}.pdf",
            attachment_filename=filename,
            attachment_size=2048,
            attachment_mime_type="application/pdf",
            deleted_at=datetime.now(UTC) if deleted else None,
        )
        session.add(message)
        await session.commit()
        return str(message.id)


class TestPartnerSearch:
    """GET /api/v1/chat/rooms/{room_id}/search"""

    async def test_finds_message_by_partial_word(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _partner_message(client, partner_with_rooms, rooms["admin"], "Пришлите реквизиты для оплаты")
        await _partner_message(client, partner_with_rooms, rooms["admin"], "Спасибо, получил")

        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "рек"},
            headers=auth(partner_with_rooms),
        )

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert len(body["items"]) == 1
        assert "реквизиты" in body["items"][0]["text"]

    async def test_search_is_case_insensitive(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _partner_message(client, partner_with_rooms, rooms["admin"], "Реквизиты обновили")

        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "РЕКВИЗИТЫ"},
            headers=auth(partner_with_rooms),
        )

        assert resp.json()["total"] == 1

    async def test_finds_file_by_name(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _store_file_message(rooms["admin"], filename="Реквизиты_Кирикова_С.А.pdf")
        await _store_file_message(rooms["admin"], filename="Акт сверки.pdf")

        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "кирикова"},
            headers=auth(partner_with_rooms),
        )

        body = resp.json()
        assert body["total"] == 1
        assert body["items"][0]["attachment_filename"] == "Реквизиты_Кирикова_С.А.pdf"

    async def test_underscore_is_not_a_wildcard(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        """`_` в запросе — обычный символ, а не «любой символ» LIKE."""
        rooms = await _rooms(client, partner_with_rooms)
        await _partner_message(client, partner_with_rooms, rooms["admin"], "тест_один")
        await _partner_message(client, partner_with_rooms, rooms["admin"], "тестXодин")

        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "тест_один"},
            headers=auth(partner_with_rooms),
        )

        items = resp.json()["items"]
        assert [item["text"] for item in items] == ["тест_один"]

    async def test_total_and_pagination(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        for index in range(3):
            await _partner_message(client, partner_with_rooms, rooms["admin"], f"Счёт №{index} готов")

        first = (
            await client.get(
                f"/api/v1/chat/rooms/{rooms['admin']}/search",
                params={"q": "счёт", "limit": 2},
                headers=auth(partner_with_rooms),
            )
        ).json()
        second = (
            await client.get(
                f"/api/v1/chat/rooms/{rooms['admin']}/search",
                params={"q": "счёт", "limit": 2, "offset": 2},
                headers=auth(partner_with_rooms),
            )
        ).json()

        assert first["total"] == second["total"] == 3
        assert len(first["items"]) == 2
        assert len(second["items"]) == 1
        # Новые сверху: первая страница начинается с последнего сообщения.
        assert first["items"][0]["text"] == "Счёт №2 готов"

    async def test_deleted_messages_are_hidden(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _store_file_message(rooms["admin"], filename="Удалённый_договор.pdf", deleted=True)

        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "договор"},
            headers=auth(partner_with_rooms),
        )

        assert resp.json() == {"query": "договор", "total": 0, "items": []}

    async def test_short_query_rejected(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "р"},
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 422

    async def test_other_partner_room_forbidden(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        partner_token2: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "реквизиты"},
            headers=auth(partner_token2),
        )
        assert resp.status_code == 403

    async def test_requires_authentication(self, client: AsyncClient, partner_with_rooms: str):
        rooms = await _rooms(client, partner_with_rooms)
        resp = await client.get(
            f"/api/v1/chat/rooms/{rooms['admin']}/search",
            params={"q": "реквизиты"},
        )
        assert resp.status_code in (401, 403)


class TestAdminSearch:
    """GET /api/v1/admin/chat/rooms/{room_id}/search"""

    async def test_admin_sees_messages_of_partner_room(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _partner_message(client, partner_with_rooms, rooms["admin"], "Клиент оплатил вчера")
        await _admin_message(client, admin_token, rooms["admin"], "Принял, проверю")

        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/search",
            params={"q": "оплатил"},
            headers=auth(admin_token),
        )

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["items"][0]["text"] == "Клиент оплатил вчера"

    async def test_admin_without_access_denied(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        second_admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/search",
            params={"q": "оплатил"},
            headers=auth(second_admin_token),
        )
        assert resp.status_code in (403, 404)

    async def test_admin_searches_files_by_name(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        await _store_file_message(rooms["admin"], filename="Ходатайство_об_исключении.pdf")

        resp = await client.get(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/search",
            params={"q": "ходатайство"},
            headers=auth(admin_token),
        )

        body = resp.json()
        assert body["total"] == 1
        assert body["items"][0]["attachment_filename"] == "Ходатайство_об_исключении.pdf"
