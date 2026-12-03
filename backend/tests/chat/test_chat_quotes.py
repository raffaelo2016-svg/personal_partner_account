"""Цитата в чате: ответ на фрагмент сообщения или на файл.

Цитата живёт только в кабинете: в Битрикс24 не уходит и оттуда не приходит.
Здесь проверяем снимок автора и фрагмента, изоляцию комнат и поведение,
когда оригинал удаляют.
"""

import json
from unittest.mock import AsyncMock, patch
from uuid import UUID, uuid4

from httpx import AsyncClient

from app.integrations.bitrix24.chat import _chat_delivery_operation
from app.models.bitrix_installation import BitrixInstallation
from app.models.chat import ChatMessage
from app.models.partner import Partner
from tests.chat.conftest import auth
from tests.conftest import async_session_test


async def _rooms(client: AsyncClient, token: str) -> dict[str, str]:
    rooms = (await client.get("/api/v1/chat/rooms", headers=auth(token))).json()
    return {room["type"]: room["id"] for room in rooms}


async def _admin_message(client: AsyncClient, admin_token: str, room_id: str, text: str) -> dict:
    resp = await client.post(
        f"/api/v1/admin/chat/rooms/{room_id}/messages",
        json={"text": text},
        headers=auth(admin_token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


class TestChatQuote:
    async def test_partner_quotes_admin_fragment(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        text = "Подскажите, какой документ нужен по делу?"
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], text)

        start = text.index("какой документ")
        end = start + len("какой документ")
        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={
                "text": "Этот подойдёт?",
                "reply": {
                    "message_id": original["id"],
                    "snippet": "какой документ",
                    "selection_start": start,
                    "selection_end": end,
                },
            },
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 201, resp.text
        reply = resp.json()["reply"]
        assert reply["message_id"] == original["id"]
        assert reply["snippet"] == "какой документ"
        assert reply["author_name"] == "Админ Тестовый"
        assert reply["selection_start"] == start
        assert reply["selection_end"] == end
        assert reply["deleted"] is False

    async def test_quote_visible_in_message_list(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Список документов")
        await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={
                "text": "Уточняю",
                "reply": {"message_id": original["id"], "snippet": "Список"},
            },
            headers=auth(partner_with_rooms),
        )

        messages = (
            await client.get(f"/api/v1/chat/rooms/{rooms['admin']}/messages", headers=auth(partner_with_rooms))
        ).json()
        quoted = next(m for m in messages if m["text"] == "Уточняю")
        assert quoted["reply"]["message_id"] == original["id"]
        assert quoted["reply"]["snippet"] == "Список"
        # Без смещений подсветка не строится — фронт найдёт фрагмент поиском.
        assert quoted["reply"]["selection_start"] is None

    async def test_admin_quotes_partner_company(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = (
            await client.post(
                f"/api/v1/chat/rooms/{rooms['admin']}/messages",
                json={"text": "Клиент готов к проверке"},
                headers=auth(partner_with_rooms),
            )
        ).json()

        resp = await client.post(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/messages",
            json={
                "text": "Проверим сегодня",
                "reply": {"message_id": original["id"], "snippet": "готов к проверке"},
            },
            headers=auth(admin_token),
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["reply"]["author_name"] == "Иванов Иван"

    async def test_quote_from_other_room_rejected(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        foreign = (
            await client.post(
                f"/api/v1/chat/rooms/{rooms['tech_support']}/messages",
                json={"text": "Сообщение техподдержки"},
                headers=auth(partner_with_rooms),
            )
        ).json()

        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={"text": "Цитирую чужое", "reply": {"message_id": foreign["id"], "snippet": "Сообщение"}},
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 400

    async def test_quote_deleted_message_rejected(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Скоро удалю")
        deleted = await client.delete(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/messages/{original['id']}",
            headers=auth(admin_token),
        )
        assert deleted.status_code == 204

        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={"text": "Ответ на удалённое", "reply": {"message_id": original["id"], "snippet": "Скоро"}},
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 400

    async def test_quote_survives_original_deletion(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Договор отправил в личный кабинет")
        quoted = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={"text": "Понял", "reply": {"message_id": original["id"], "snippet": "Договор"}},
            headers=auth(partner_with_rooms),
        )
        assert quoted.status_code == 201

        await client.delete(
            f"/api/v1/admin/chat/rooms/{rooms['admin']}/messages/{original['id']}",
            headers=auth(admin_token),
        )

        messages = (
            await client.get(f"/api/v1/chat/rooms/{rooms['admin']}/messages", headers=auth(partner_with_rooms))
        ).json()
        reply = next(m for m in messages if m["text"] == "Понял")["reply"]
        assert reply["deleted"] is True
        assert reply["snippet"] == "Договор"
        assert reply["author_name"] == "Админ Тестовый"

    async def test_snippet_falls_back_to_message_start(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Длинный текст без выделения")

        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={"text": "Отвечаю целиком", "reply": {"message_id": original["id"], "snippet": "   "}},
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["reply"]["snippet"] == "Длинный текст без выделения"

    async def test_mismatched_offsets_dropped(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Фрагмент для проверки")

        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={
                "text": "Сбитые смещения",
                "reply": {
                    "message_id": original["id"],
                    "snippet": "Фрагмент",
                    "selection_start": 0,
                    "selection_end": 400,
                },
            },
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["reply"]["selection_start"] is None

    async def test_quote_of_attachment_keeps_filename(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_user,
    ):
        rooms = await _rooms(client, partner_with_rooms)
        async with async_session_test() as session:
            file_message = ChatMessage(
                room_id=UUID(rooms["admin"]),
                sender_id=admin_user.id,
                sender_type="admin",
                text="",
                attachment_s3_key="chat/dogovor.pdf",
                attachment_filename="dogovor.pdf",
                attachment_size=1024,
                attachment_mime_type="application/pdf",
            )
            session.add(file_message)
            await session.commit()
            file_message_id = str(file_message.id)

        resp = await client.post(
            f"/api/v1/chat/rooms/{rooms['admin']}/messages",
            json={"text": "По этому договору", "reply": {"message_id": file_message_id}},
            headers=auth(partner_with_rooms),
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["reply"]["attachment_filename"] == "dogovor.pdf"

    async def test_attachment_and_quote_go_together(
        self,
        client: AsyncClient,
        partner_with_rooms: str,
        admin_token: str,
    ):
        """Ответ с файлом — одно сообщение: и цитата, и вложение."""
        rooms = await _rooms(client, partner_with_rooms)
        original = await _admin_message(client, admin_token, rooms["admin"], "Пришлите сканы паспорта")

        with patch(
            "app.api.chat.upload_chat_file",
            AsyncMock(return_value=("chat/scan.pdf", "scan.pdf", 12, "application/pdf")),
        ):
            resp = await client.post(
                f"/api/v1/chat/rooms/{rooms['admin']}/attachments",
                data={
                    "text": "Сканы во вложении",
                    "reply_message_id": original["id"],
                    "reply_snippet": "сканы паспорта",
                },
                files={"file": ("scan.pdf", b"%PDF-1.4 test", "application/pdf")},
                headers=auth(partner_with_rooms),
            )

        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body["attachment_filename"] == "scan.pdf"
        assert body["reply"]["snippet"] == "сканы паспорта"
        assert body["reply"]["message_id"] == original["id"]

    async def test_quote_not_sent_to_bitrix(self):
        """В исходящую операцию Битрикса попадает только текст сообщения."""
        message = ChatMessage(
            id=uuid4(),
            room_id=uuid4(),
            sender_type="user",
            text="Ответ партнёра",
            reply_to_id=uuid4(),
            reply_author_name="Сотрудник",
            reply_snippet="Секретный фрагмент цитаты",
            reply_selection_start=0,
            reply_selection_end=25,
        )
        partner = Partner(bitrix_chat_id="chat42")
        installation = BitrixInstallation(member_id="member-1", im_bot_id=None)

        _method, payload = _chat_delivery_operation(message, partner, installation)

        assert "Секретный фрагмент цитаты" not in json.dumps(payload, ensure_ascii=False)
        assert payload["MESSAGE"] == "Ответ партнёра"
