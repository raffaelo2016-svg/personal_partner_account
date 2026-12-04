"""Скачивание файлов из чата: содержимое, имя файла и права доступа.

Хранилище (S3) в тестах не поднимается: чтение файла подменяется
заглушкой, а сообщение с вложением кладётся прямо в тестовую БД.
"""

import uuid
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch
from urllib.parse import unquote

from httpx import AsyncClient

from app.models.chat import ChatMessage
from tests.chat.conftest import auth
from tests.conftest import async_session_test

FILE_BYTES = b"%PDF-1.4 attachment content"
PARTNER_FILENAME = "Акт сверки 2026.pdf"


async def _room_id(client: AsyncClient, token: str, room_type: str = "admin") -> str:
    resp = await client.get("/api/v1/chat/rooms", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return next(room["id"] for room in resp.json() if room["type"] == room_type)


async def _store_message(
    room_id: str,
    *,
    filename: str | None = PARTNER_FILENAME,
    s3_key: str | None = "uploads/already-stored.pdf",
    mime_type: str | None = "application/pdf",
    deleted: bool = False,
) -> str:
    """Положить в комнату сообщение с файлом (или без него), вернуть id."""
    async with async_session_test() as session:
        message = ChatMessage(
            room_id=uuid.UUID(room_id),
            sender_type="user",
            text="Документ",
            attachment_s3_key=s3_key,
            attachment_filename=filename,
            attachment_size=113_152,
            attachment_mime_type=mime_type,
            deleted_at=datetime.now(UTC) if deleted else None,
        )
        session.add(message)
        await session.commit()
        return str(message.id)


def _download_patch():
    """Подмена чтения из хранилища: файл «есть» и весит несколько байт."""
    return patch(
        "app.services.chat_service.download_file_async",
        new=AsyncMock(return_value=FILE_BYTES),
    )


def _disposition_filename(resp) -> str:
    header = resp.headers["content-disposition"]
    assert header.startswith("attachment;"), header
    marker = "filename*=UTF-8''"
    assert marker in header, header
    return unquote(header.split(marker, 1)[1])


class TestPartnerAttachmentDownload:
    async def test_downloads_own_file(self, client: AsyncClient, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        with _download_patch():
            resp = await client.get(
                f"/api/v1/chat/messages/{message_id}/attachment",
                headers=auth(partner_with_rooms),
            )

        assert resp.status_code == 200, resp.text
        assert resp.content == FILE_BYTES
        assert resp.headers["content-type"] == "application/pdf"
        assert _disposition_filename(resp) == PARTNER_FILENAME
        assert resp.headers["cache-control"] == "no-store"

    async def test_other_partner_forbidden(self, client: AsyncClient, partner_with_rooms, partner2_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        with _download_patch():
            resp = await client.get(
                f"/api/v1/chat/messages/{message_id}/attachment",
                headers=auth(partner2_with_rooms),
            )

        assert resp.status_code == 403

    async def test_message_without_attachment_not_found(self, client: AsyncClient, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id, filename=None, s3_key=None, mime_type=None)

        resp = await client.get(
            f"/api/v1/chat/messages/{message_id}/attachment",
            headers=auth(partner_with_rooms),
        )

        assert resp.status_code == 404

    async def test_deleted_message_not_found(self, client: AsyncClient, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id, deleted=True)

        resp = await client.get(
            f"/api/v1/chat/messages/{message_id}/attachment",
            headers=auth(partner_with_rooms),
        )

        assert resp.status_code == 404

    async def test_unknown_and_malformed_id_not_found(self, client: AsyncClient, partner_with_rooms):
        for message_id in (str(uuid.uuid4()), "не-uuid"):
            resp = await client.get(
                f"/api/v1/chat/messages/{message_id}/attachment",
                headers=auth(partner_with_rooms),
            )
            assert resp.status_code == 404, message_id

    async def test_filename_with_path_is_saved_as_name_only(self, client: AsyncClient, partner_with_rooms):
        """Имя из хранилища не должно превращаться в путь при сохранении."""
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id, filename="../../etc/passwd")

        with _download_patch():
            resp = await client.get(
                f"/api/v1/chat/messages/{message_id}/attachment",
                headers=auth(partner_with_rooms),
            )

        assert resp.status_code == 200
        assert _disposition_filename(resp) == "passwd"

    async def test_unauthenticated_rejected(self, client: AsyncClient, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        resp = await client.get(f"/api/v1/chat/messages/{message_id}/attachment")

        assert resp.status_code in (401, 403)


class TestAdminAttachmentDownload:
    async def test_manager_downloads_partner_file(self, client: AsyncClient, admin_token, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        with _download_patch():
            resp = await client.get(
                f"/api/v1/admin/chat/messages/{message_id}/attachment",
                headers=auth(admin_token),
            )

        assert resp.status_code == 200, resp.text
        assert resp.content == FILE_BYTES
        assert _disposition_filename(resp) == PARTNER_FILENAME

    async def test_superadmin_downloads_partner_file(self, client: AsyncClient, superadmin_token, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        with _download_patch():
            resp = await client.get(
                f"/api/v1/admin/chat/messages/{message_id}/attachment",
                headers=auth(superadmin_token),
            )

        assert resp.status_code == 200

    async def test_foreign_admin_forbidden(self, client: AsyncClient, second_admin_token, partner_with_rooms):
        """Админ, за которым партнёр не закреплён, файл не получает."""
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        with _download_patch():
            resp = await client.get(
                f"/api/v1/admin/chat/messages/{message_id}/attachment",
                headers=auth(second_admin_token),
            )

        assert resp.status_code == 403

    async def test_file_from_non_staff_room_not_found(self, client: AsyncClient, superadmin_token, partner_with_rooms):
        """Файлы из личных комнат партнёра (нейропомощник) сотруднику не отдаём."""
        room_id = await _room_id(client, partner_with_rooms, room_type="ai_assistant")
        message_id = await _store_message(room_id)

        resp = await client.get(
            f"/api/v1/admin/chat/messages/{message_id}/attachment",
            headers=auth(superadmin_token),
        )

        assert resp.status_code == 404

    async def test_partner_cannot_use_admin_endpoint(self, client: AsyncClient, partner_with_rooms):
        room_id = await _room_id(client, partner_with_rooms)
        message_id = await _store_message(room_id)

        resp = await client.get(
            f"/api/v1/admin/chat/messages/{message_id}/attachment",
            headers=auth(partner_with_rooms),
        )

        assert resp.status_code == 403
