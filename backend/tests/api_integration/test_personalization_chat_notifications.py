"""Персонализация, этап 4: адресные уведомления о сообщениях в admin-чате.

Проверяем: уведомление получает только персональный администратор партнёра
(или суперадмины, если он не назначен), у каждого админа свой счётчик
непрочитанного, дубликаты не плодятся, открытие комнаты гасит уведомление
только у открывшего. Bitrix не участвует: кабинетные уведомления от него
не зависят.
"""

import json
from collections import deque
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from starlette.websockets import WebSocketDisconnect

from tests.api_integration.conftest import _login, auth
from tests.conftest import async_session_test


@pytest.fixture
async def second_admin_token(client: AsyncClient, second_admin_user):
    return await _login(client, "integ_admin2@test.com", "admin123")


async def _admin_room(client: AsyncClient, partner_token: str) -> dict:
    rooms = (await client.get("/api/v1/chat/rooms", headers=auth(partner_token))).json()
    return next(room for room in rooms if room["type"] == "admin")


async def _send_partner_message(client: AsyncClient, partner_token: str, room_id: str, text: str) -> dict:
    resp = await client.post(
        f"/api/v1/chat/rooms/{room_id}/messages",
        json={"text": text},
        headers=auth(partner_token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _notifications(client: AsyncClient, token: str, *, unread_only: bool = False) -> list[dict]:
    params = {"is_read": "false"} if unread_only else {}
    resp = await client.get("/api/v1/notifications", params=params, headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


async def _chat_notifications(client: AsyncClient, token: str, *, unread_only: bool = False) -> list[dict]:
    items = await _notifications(client, token, unread_only=unread_only)
    return [item for item in items if item["type"] == "chat_message"]


class _FakeWebSocket:
    """Минимальная замена Starlette WebSocket для вызова обработчика чата."""

    def __init__(self, messages: list[dict]) -> None:
        self.headers: dict[str, str] = {}
        self.sent: list[dict] = []
        self._messages = deque(json.dumps(message) for message in messages)

    async def accept(self) -> None:
        pass

    async def send_json(self, payload: dict) -> None:
        self.sent.append(payload)

    async def receive_text(self) -> str:
        if not self._messages:
            raise WebSocketDisconnect()
        return self._messages.popleft()

    async def close(self, code: int = 1000, reason: str | None = None) -> None:
        pass


async def _ws_admin_read(admin_token: str, room_id: str) -> None:
    """То же, что шлёт AdminChat после new_message в открытой комнате."""
    from app.api.ws_chat import websocket_chat

    ws = _FakeWebSocket(
        [
            {"type": "auth", "token": admin_token},
            {"type": "read", "room_id": room_id, "reader_role": "admin"},
        ]
    )
    await websocket_chat(ws)


async def _assign(client: AsyncClient, super_admin_token: str, admin_id: str, partner_id: str) -> None:
    resp = await client.put(
        f"/api/v1/admin/users/{admin_id}/partners",
        json={"partner_ids": [partner_id]},
        headers=auth(super_admin_token),
    )
    assert resp.status_code == 200, resp.text


async def _unread_chat(client: AsyncClient, token: str) -> int:
    resp = await client.get("/api/v1/admin/chat/unread-count", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()["unread_count"]


class TestChatNotificationRecipients:
    async def test_manager_only_gets_notification(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        second_admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)

        await _send_partner_message(client, partner_token, room["id"], "Нужна помощь по клиенту")

        chat = await _chat_notifications(client, admin_token)
        assert len(chat) == 1
        assert chat[0]["title"] == "Новое сообщение от Test Co"
        assert chat[0]["message"] == "Нужна помощь по клиенту"
        assert chat[0]["link"] == f"/admin/chat?room={room['id']}"
        assert chat[0]["is_read"] is False

        # Остальным админам — ничего, отправителю — тоже.
        assert await _chat_notifications(client, second_admin_token) == []
        assert await _chat_notifications(client, super_admin_token) == []
        assert await _chat_notifications(client, partner_token) == []

        assert await _unread_chat(client, admin_token) == 1
        assert await _unread_chat(client, second_admin_token) == 0

    async def test_without_manager_only_superadmins_notified(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_token,
        second_admin_token,
        super_admin_token,
    ):
        room = await _admin_room(client, partner_token)

        await _send_partner_message(client, partner_token, room["id"], "Общий вопрос")

        # Чат незакреплённого партнёра виден и уведомляет только суперадминов.
        chat = await _chat_notifications(client, super_admin_token)
        assert len(chat) == 1
        assert chat[0]["link"] == f"/admin/chat?room={room['id']}"
        assert await _chat_notifications(client, admin_token) == []
        assert await _chat_notifications(client, second_admin_token) == []

    async def test_dedup_keeps_one_unread_row_and_updates_text(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)

        await _send_partner_message(client, partner_token, room["id"], "Первое сообщение")
        await _send_partner_message(client, partner_token, room["id"], "Второе сообщение")

        chat = await _chat_notifications(client, admin_token)
        assert len(chat) == 1, "одно непрочитанное уведомление на пару админ + комната"
        assert chat[0]["message"] == "Второе сообщение"
        assert await _unread_chat(client, admin_token) == 1

        # После прочтения следующее сообщение снова создаёт непрочитанное.
        await client.get(f"/api/v1/admin/chat/rooms/{room['id']}/messages", headers=auth(admin_token))
        await _send_partner_message(client, partner_token, room["id"], "Третье сообщение")

        chat = await _chat_notifications(client, admin_token)
        assert len(chat) == 2
        assert await _chat_notifications(client, admin_token, unread_only=True) == [chat[0]]

    async def test_attachment_message_notifies_with_filename(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)

        with patch("app.services.chat_service.upload_file_async", new_callable=AsyncMock) as upload:
            upload.return_value = "chat/2026/11/report.pdf"
            resp = await client.post(
                f"/api/v1/chat/rooms/{room['id']}/attachments",
                files={"file": ("report.pdf", b"%PDF-1.4 test", "application/pdf")},
                data={"text": ""},
                headers=auth(partner_token),
            )
        assert resp.status_code == 201, resp.text

        chat = await _chat_notifications(client, admin_token)
        assert len(chat) == 1
        assert chat[0]["message"] == "Файл: report.pdf"


class TestPerViewerCounts:
    async def test_ws_read_after_new_message_clears_personal_counter(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        super_admin_token,
    ):
        """Прочитанное на лету сообщение в открытой комнате гасит личный счётчик."""
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)

        # Админ открыл комнату — у него появилась личная отметка прочтения.
        opened = await client.get(
            f"/api/v1/admin/chat/rooms/{room['id']}/messages",
            headers=auth(admin_token),
        )
        assert opened.status_code == 200

        await _send_partner_message(client, partner_token, room["id"], "Сообщение в открытом чате")
        rooms = (await client.get("/api/v1/admin/chat/rooms", headers=auth(admin_token))).json()
        assert next(r for r in rooms if r["id"] == room["id"])["unread_count"] == 1

        # Фронт прислал read по WS, потому что этот чат у админа открыт.
        await _ws_admin_read(admin_token, room["id"])

        rooms = (await client.get("/api/v1/admin/chat/rooms", headers=auth(admin_token))).json()
        assert next(r for r in rooms if r["id"] == room["id"])["unread_count"] == 0

    async def test_room_list_counts_are_per_viewer(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        second_admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)
        await _send_partner_message(client, partner_token, room["id"], "Только менеджеру")

        rooms = (await client.get("/api/v1/admin/chat/rooms", headers=auth(admin_token))).json()
        assert next(r for r in rooms if r["id"] == room["id"])["unread_count"] == 1

        # Второй админ чужой чат не видит вовсе.
        other_rooms = (await client.get("/api/v1/admin/chat/rooms", headers=auth(second_admin_token))).json()
        assert other_rooms == []

    async def test_opening_room_marks_only_own_notifications_read(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        second_admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)
        await _send_partner_message(client, partner_token, room["id"], "Ответственному")

        assert await _unread_chat(client, admin_token) == 1
        assert await _unread_chat(client, super_admin_token) == 0

        # Суперадмин открывает комнату, но чужое уведомление не гасит.
        await client.get(f"/api/v1/admin/chat/rooms/{room['id']}/messages", headers=auth(super_admin_token))
        assert await _unread_chat(client, admin_token) == 1
        assert len(await _chat_notifications(client, admin_token, unread_only=True)) == 1

        await client.get(f"/api/v1/admin/chat/rooms/{room['id']}/messages", headers=auth(admin_token))
        assert await _unread_chat(client, admin_token) == 0
        assert await _chat_notifications(client, admin_token, unread_only=True) == []
        assert await _unread_chat(client, second_admin_token) == 0

    async def test_partner_delivery_status_still_updated(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        admin_user,
        admin_token,
        super_admin_token,
    ):
        """Глобальная отметка доставки для партнёра не изменилась (этап 4)."""
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)
        sent = await _send_partner_message(client, partner_token, room["id"], "Проверим галочки")

        partner_messages = (
            await client.get(f"/api/v1/chat/rooms/{room['id']}/messages", headers=auth(partner_token))
        ).json()
        before = next(m for m in partner_messages if m["id"] == sent["id"])
        assert before["delivery_status"] != "read"

        await client.get(f"/api/v1/admin/chat/rooms/{room['id']}/messages", headers=auth(admin_token))

        partner_messages = (
            await client.get(f"/api/v1/chat/rooms/{room['id']}/messages", headers=auth(partner_token))
        ).json()
        after = next(m for m in partner_messages if m["id"] == sent["id"])
        assert after["delivery_status"] == "read"


class TestAssignmentNotification:
    async def test_new_admin_notified_old_admin_not_spammed(
        self,
        client: AsyncClient,
        partner,
        admin_user,
        second_admin_user,
        second_admin_token,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(second_admin_user.id), str(partner.id))

        second = [n for n in await _notifications(client, second_admin_token) if n["type"] == "partner_assigned"]
        assert len(second) == 1
        assert second[0]["title"] == "Вам закреплены партнёры"
        assert second[0]["link"] == "/admin/partners"
        assert "Test Co" in second[0]["message"]

        # Перезакрепляем на другого администратора: новому — уведомление,
        # прежнему — ни одного нового.
        other_token = await _login(client, "integ_admin@test.com", "admin123")
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))

        fresh = [n for n in await _notifications(client, other_token) if n["type"] == "partner_assigned"]
        assert len(fresh) == 1
        assert "Test Co" in fresh[0]["message"]

        second_after = [n for n in await _notifications(client, second_admin_token) if n["type"] == "partner_assigned"]
        assert len(second_after) == 1, "старому админу новых уведомлений не приходит"

    async def test_self_assignment_does_not_notify(
        self,
        client: AsyncClient,
        partner,
        super_admin_user,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(super_admin_user.id), str(partner.id))

        own = [n for n in await _notifications(client, super_admin_token) if n["type"] == "partner_assigned"]
        assert own == []


class TestNoBitrixDependency:
    async def test_notifications_created_without_bitrix_response(
        self,
        client: AsyncClient,
        partner,
        partner_token,
        super_admin_token,
    ):
        room = await _admin_room(client, partner_token)
        with patch(
            "app.integrations.bitrix24.chat.schedule_chat_message",
            new_callable=AsyncMock,
        ) as schedule:
            schedule.return_value = False
            await _send_partner_message(client, partner_token, room["id"], "Кабинет без Bitrix")

        assert schedule.await_count == 1
        assert len(await _chat_notifications(client, super_admin_token)) == 1

    def test_notification_service_has_no_bitrix_imports(self):
        import inspect

        from app.services import notification_service

        source = inspect.getsource(notification_service).lower()
        assert "bitrix" not in source


async def _notification_rows(user_id: str, notif_type: str | None = None) -> list:
    """Прямой запрос к БД: проверяем nullable-поле chat_room_id."""
    from sqlalchemy import select

    from app.models.notification import Notification

    async with async_session_test() as session:
        stmt = select(Notification).where(Notification.user_id == user_id)
        if notif_type is not None:
            stmt = stmt.where(Notification.type == notif_type)
        return list((await session.execute(stmt.order_by(Notification.created_at.asc()))).scalars().all())


class TestNotificationRowShape:
    async def test_chat_room_id_is_persisted(
        self,
        client: AsyncClient,
        partner,
        partner_user,
        partner_token,
        admin_user,
        super_admin_token,
    ):
        await _assign(client, super_admin_token, str(admin_user.id), str(partner.id))
        room = await _admin_room(client, partner_token)
        await _send_partner_message(client, partner_token, room["id"], "Сохраним комнату")

        admin_rows = await _notification_rows(str(admin_user.id), "chat_message")
        assert len(admin_rows) == 1
        assert str(admin_rows[0].chat_room_id) == room["id"]
        # У партнёра уведомлений нет.
        assert await _notification_rows(str(partner_user.id)) == []
