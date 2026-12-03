"""Реакции на сообщения чата: API, права, сводка, лимиты и БД-ограничения.

S3 не нужен: реакции — это только эмодзи-строка, а кастомные эмодзи
создаём записями в БД (их картинки в этих тестах не читаются).
"""

import uuid
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from app.api.ws_chat import broadcast_reactions_updated, manager
from app.core.security import hash_password
from app.models.chat import ChatMessage, ChatMessageReaction
from app.models.emoji import CustomEmoji
from app.models.user import User
from tests.chat.conftest import auth, login_user
from tests.conftest import async_session_test

ROOM_TYPES = {"admin", "tech_support", "arbitration_manager", "assistant", "ai_assistant"}


# ── Помощники ─────────────────────────────────────────────────────


async def _rooms(client: AsyncClient, token: str) -> list[dict]:
    resp = await client.get("/api/v1/chat/rooms", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _room_id(client: AsyncClient, token: str, room_type: str = "admin") -> str:
    rooms = await _rooms(client, token)
    assert {room["type"] for room in rooms} == ROOM_TYPES
    return next(room["id"] for room in rooms if room["type"] == room_type)


async def _send(client: AsyncClient, token: str, room_id: str, text: str = "Привет") -> dict:
    resp = await client.post(
        f"/api/v1/chat/rooms/{room_id}/messages",
        json={"text": text},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _react(client: AsyncClient, token: str, message_id: str, emoji):
    return await client.post(
        f"/api/v1/chat/messages/{message_id}/reactions",
        json={"emoji": emoji},
        headers=auth(token),
    )


async def _partner_messages(client: AsyncClient, token: str, room_id: str) -> list[dict]:
    resp = await client.get(f"/api/v1/chat/rooms/{room_id}/messages", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _admin_messages(client: AsyncClient, token: str, room_id: str) -> list[dict]:
    resp = await client.get(f"/api/v1/admin/chat/rooms/{room_id}/messages", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _create_custom_emoji(code: str, *, is_active: bool = True) -> None:
    async with async_session_test() as session:
        session.add(
            CustomEmoji(
                code=code,
                name=f"Эмодзи {code}",
                s3_key=f"emoji/{code}.png",
                mime_type="image/png",
                size=64,
                is_active=is_active,
                sort_order=0,
            )
        )
        await session.commit()


def _glyph(index: int) -> str:
    """Разные однокочечные эмодзи для проверки лимита."""
    return chr(0x1F600 + index)


@pytest.fixture
async def super_admin_token(client: AsyncClient):
    async with async_session_test() as session:
        session.add(
            User(
                email="chat_super@test.com",
                hashed_password=hash_password("admin123"),
                role="super_admin",
                is_active=True,
            )
        )
        await session.commit()
    return await login_user(client, "chat_super@test.com", "admin123")


# ── Переключение реакции ──────────────────────────────────────────


class TestToggleReaction:
    async def test_add_reaction(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], "👍")

        assert resp.status_code == 200, resp.text
        assert resp.json() == {
            "message_id": message["id"],
            "reactions": [{"emoji": "👍", "count": 1, "me": True}],
        }

    async def test_second_click_removes_reaction(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        await _react(client, partner_token, message["id"], "👍")
        resp = await _react(client, partner_token, message["id"], "👍")

        assert resp.status_code == 200, resp.text
        assert resp.json()["reactions"] == []

    async def test_message_response_and_list_include_reactions(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        await _react(client, partner_token, message["id"], "❤️")

        listed = await _partner_messages(client, partner_token, room_id)
        target = next(item for item in listed if item["id"] == message["id"])
        assert target["reactions"] == [{"emoji": "❤️", "count": 1, "me": True}]

    async def test_messages_without_reactions_have_empty_list(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        await _send(client, partner_token, room_id)

        listed = await _partner_messages(client, partner_token, room_id)
        assert all(item["reactions"] == [] for item in listed)

    async def test_counts_and_me_per_viewer(self, client: AsyncClient, partner_token, super_admin_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        # Партнёр ставит 👍, суперадмин — 👍 и ❤️.
        assert (await _react(client, partner_token, message["id"], "👍")).status_code == 200
        assert (await _react(client, super_admin_token, message["id"], "👍")).status_code == 200
        assert (await _react(client, super_admin_token, message["id"], "❤️")).status_code == 200

        as_partner = await _partner_messages(client, partner_token, room_id)
        partner_view = next(item for item in as_partner if item["id"] == message["id"])
        assert partner_view["reactions"] == [
            {"emoji": "👍", "count": 2, "me": True},
            {"emoji": "❤️", "count": 1, "me": False},
        ]

        as_admin = await _admin_messages(client, super_admin_token, room_id)
        admin_view = next(item for item in as_admin if item["id"] == message["id"])
        assert admin_view["reactions"] == [
            {"emoji": "👍", "count": 2, "me": True},
            {"emoji": "❤️", "count": 1, "me": True},
        ]

    async def test_reactions_are_enriched_per_message(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        first = await _send(client, partner_token, room_id, "Первый")
        second = await _send(client, partner_token, room_id, "Второй")
        await _react(client, partner_token, second["id"], "😊")

        listed = {item["id"]: item for item in await _partner_messages(client, partner_token, room_id)}
        assert listed[first["id"]]["reactions"] == []
        assert listed[second["id"]]["reactions"] == [{"emoji": "😊", "count": 1, "me": True}]


class TestReactionsBroadcast:
    async def test_new_message_payload_has_reactions(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)

        with patch("app.api.chat.broadcast_new_message", new_callable=AsyncMock) as broadcast:
            await _send(client, partner_token, room_id)

        payload = broadcast.call_args[0][0]
        assert payload["reactions"] == []

    async def test_toggle_broadcasts_reactions_updated(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        with patch("app.api.chat.broadcast_reactions_updated", new_callable=AsyncMock) as broadcast:
            resp = await _react(client, partner_token, message["id"], "🙏")

        assert resp.status_code == 200
        broadcast.assert_awaited_once()
        args = broadcast.call_args[0]
        assert args[0] == room_id
        assert args[1] == message["id"]
        assert args[2] == [{"emoji": "🙏", "count": 1, "me": True}]

    async def test_ws_helper_targets_room_participants(self):
        """Событие reactions_updated уходит именно участникам комнаты."""
        reactions = [{"emoji": "👍", "count": 1, "me": True}]
        with (
            patch(
                "app.api.ws_chat.get_room_participant_ids",
                new_callable=AsyncMock,
                return_value={"partner-user", "admin-user"},
            ) as participants,
            patch.object(manager, "broadcast_reactions_updated", new_callable=AsyncMock) as broadcast,
        ):
            await broadcast_reactions_updated("room-1", "msg-1", reactions)

        participants.assert_awaited_once_with("room-1")
        broadcast.assert_awaited_once()
        assert broadcast.call_args.args == ("room-1", "msg-1", reactions)
        assert broadcast.call_args.kwargs["target_user_ids"] == {"partner-user", "admin-user"}


# ── Доступ ────────────────────────────────────────────────────────


class TestReactionAccess:
    async def test_foreign_partner_forbidden(self, client: AsyncClient, partner_token, partner_token2):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        await _rooms(client, partner_token2)  # комнаты второго партнёра существуют

        resp = await _react(client, partner_token2, message["id"], "👍")

        assert resp.status_code == 403

    async def test_staff_allowed_in_staff_room(self, client: AsyncClient, partner_token, admin_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, admin_token, message["id"], "✅")

        assert resp.status_code == 200, resp.text
        assert resp.json()["reactions"] == [{"emoji": "✅", "count": 1, "me": True}]

    async def test_super_admin_allowed_in_staff_room(self, client: AsyncClient, partner_token, super_admin_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, super_admin_token, message["id"], "👍")

        assert resp.status_code == 200, resp.text

    async def test_admin_forbidden_in_non_staff_room(self, client: AsyncClient, partner_token, admin_token):
        room_id = await _room_id(client, partner_token, "arbitration_manager")
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, admin_token, message["id"], "👍")

        assert resp.status_code == 403

    async def test_unauthenticated_forbidden(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await client.post(
            f"/api/v1/chat/messages/{message['id']}/reactions",
            json={"emoji": "👍"},
        )

        assert resp.status_code in (401, 403)

    async def test_other_partner_room_gives_403_not_leak(self, client: AsyncClient, partner_token, partner_token2):
        """Чужое сообщение: 403 и никаких следов реакции."""
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        await _rooms(client, partner_token2)

        assert (await _react(client, partner_token2, message["id"], "👍")).status_code == 403

        listed = await _partner_messages(client, partner_token, room_id)
        target = next(item for item in listed if item["id"] == message["id"])
        assert target["reactions"] == []


# ── Не найдено и удалено ──────────────────────────────────────────


class TestReactionNotFound:
    async def test_deleted_message_returns_404(self, client: AsyncClient, partner_token, super_admin_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        deleted = await client.delete(
            f"/api/v1/admin/chat/rooms/{room_id}/messages/{message['id']}",
            headers=auth(super_admin_token),
        )
        assert deleted.status_code == 204, deleted.text

        resp = await _react(client, partner_token, message["id"], "👍")

        assert resp.status_code == 404

    async def test_unknown_message_returns_404(self, client: AsyncClient, partner_token):
        await _rooms(client, partner_token)

        resp = await _react(client, partner_token, str(uuid.uuid4()), "👍")

        assert resp.status_code == 404

    async def test_malformed_message_id_returns_404(self, client: AsyncClient, partner_token):
        await _rooms(client, partner_token)

        resp = await _react(client, partner_token, "not-a-uuid", "👍")

        assert resp.status_code == 404


# ── Валидация эмодзи ──────────────────────────────────────────────


class TestReactionValidation:
    @pytest.mark.parametrize(
        "emoji",
        ["", "   ", "hello", "not an emoji", "🙂" * 9, "🔥🔥🔥🔥🔥🔥🔥🔥🔥", "\u200d", "\ufe0f"],
    )
    async def test_invalid_unicode_emoji_returns_400(self, client: AsyncClient, partner_token, emoji):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], emoji)

        assert resp.status_code == 400, resp.text

    async def test_composite_emoji_allowed(self, client: AsyncClient, partner_token):
        """❤️ и семейный ZWJ-эмодзи — это по несколько кодовых точек."""
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        family = "👨\u200d👩\u200d👧\u200d👦"

        heart = await _react(client, partner_token, message["id"], "❤️")
        family_resp = await _react(client, partner_token, message["id"], family)

        assert heart.status_code == 200, heart.text
        assert family_resp.status_code == 200, family_resp.text

    async def test_custom_emoji_toggle(self, client: AsyncClient, partner_token):
        await _create_custom_emoji("fire")
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        added = await _react(client, partner_token, message["id"], ":fire:")
        assert added.status_code == 200, added.text
        assert added.json()["reactions"] == [{"emoji": ":fire:", "count": 1, "me": True}]

        removed = await _react(client, partner_token, message["id"], ":fire:")
        assert removed.status_code == 200, removed.text
        assert removed.json()["reactions"] == []

    async def test_unknown_custom_emoji_returns_400(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], ":nope:")

        assert resp.status_code == 400

    async def test_inactive_custom_emoji_returns_400(self, client: AsyncClient, partner_token):
        await _create_custom_emoji("old_fire", is_active=False)
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], ":old_fire:")

        assert resp.status_code == 400

    @pytest.mark.parametrize("payload", [{}, {"emoji": None}])
    async def test_missing_or_null_emoji_returns_400(self, client: AsyncClient, partner_token, payload):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await client.post(
            f"/api/v1/chat/messages/{message['id']}/reactions",
            json=payload,
            headers=auth(partner_token),
        )

        assert resp.status_code == 400, resp.text

    @pytest.mark.parametrize("emoji", [":fire", "fire:", ":FIRE:", "::", ":a:", ":fire::"])
    async def test_malformed_custom_code_returns_400(self, client: AsyncClient, partner_token, emoji):
        await _create_custom_emoji("fire")
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], emoji)

        assert resp.status_code == 400, resp.text

    async def test_emoji_is_trimmed(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        resp = await _react(client, partner_token, message["id"], "  👍  ")

        assert resp.status_code == 200, resp.text
        assert resp.json()["reactions"][0]["emoji"] == "👍"


# ── Лимит реакций ─────────────────────────────────────────────────


class TestReactionLimit:
    async def test_twenty_reactions_allowed_twenty_first_rejected(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        for index in range(20):
            resp = await _react(client, partner_token, message["id"], _glyph(index))
            assert resp.status_code == 200, (index, resp.text)

        overflow = await _react(client, partner_token, message["id"], _glyph(20))
        assert overflow.status_code == 400

        listed = await _partner_messages(client, partner_token, room_id)
        target = next(item for item in listed if item["id"] == message["id"])
        assert len(target["reactions"]) == 20

    async def test_removing_reaction_frees_a_limit_slot(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        for index in range(20):
            assert (await _react(client, partner_token, message["id"], _glyph(index))).status_code == 200

        # Снимаем одну и добавляем новую — лимит не должен мешать.
        assert (await _react(client, partner_token, message["id"], _glyph(0))).status_code == 200
        resp = await _react(client, partner_token, message["id"], _glyph(20))

        assert resp.status_code == 200, resp.text


# ── Ограничения БД ───────────────────────────────────────────────


class TestReactionPersistence:
    async def test_duplicate_reaction_violates_unique_constraint(
        self, client: AsyncClient, partner_token, partner_user
    ):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        message_uuid = uuid.UUID(message["id"])
        user_uuid = partner_user[0].id

        async with async_session_test() as session:
            session.add_all(
                [
                    ChatMessageReaction(message_id=message_uuid, user_id=user_uuid, emoji="👍"),
                    ChatMessageReaction(message_id=message_uuid, user_id=user_uuid, emoji="👍"),
                ]
            )
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

        async with async_session_test() as session:
            count = (await session.execute(select(func.count()).select_from(ChatMessageReaction))).scalar()
        assert count == 0

    async def test_deleting_message_cascades_reactions(self, client: AsyncClient, partner_token, partner_user):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)
        assert (await _react(client, partner_token, message["id"], "👍")).status_code == 200

        async with async_session_test() as session:
            await session.execute(delete(ChatMessage).where(ChatMessage.id == uuid.UUID(message["id"])))
            await session.commit()

        async with async_session_test() as session:
            count = (await session.execute(select(func.count()).select_from(ChatMessageReaction))).scalar()
        assert count == 0

    async def test_deleting_user_cascades_reactions(self, client: AsyncClient, partner_token):
        room_id = await _room_id(client, partner_token)
        message = await _send(client, partner_token, room_id)

        async with async_session_test() as session:
            reactor = User(
                email="ghost_reactor@test.com",
                hashed_password=hash_password("password123"),
                role="partner",
                is_active=True,
            )
            session.add(reactor)
            await session.flush()
            session.add(
                ChatMessageReaction(
                    message_id=uuid.UUID(message["id"]),
                    user_id=reactor.id,
                    emoji="🙂",
                )
            )
            await session.commit()
            reactor_id = reactor.id

        async with async_session_test() as session:
            await session.execute(delete(User).where(User.id == reactor_id))
            await session.commit()

        async with async_session_test() as session:
            count = (await session.execute(select(func.count()).select_from(ChatMessageReaction))).scalar()
        assert count == 0
