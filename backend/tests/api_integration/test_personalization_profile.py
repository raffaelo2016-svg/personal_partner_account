"""Профиль пользователя и аватар: чтение, PATCH, загрузка и удаление файла.

S3 подменяется моками: сеть и MinIO в тестах не нужны.
"""

from unittest.mock import AsyncMock, patch

from httpx import AsyncClient

from app.services import avatar_service
from tests.api_integration.conftest import auth

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 64
WEBP_BYTES = b"RIFF" + (64).to_bytes(4, "little") + b"WEBP" + b"\x00" * 64


class TestGetProfile:
    async def test_partner_profile(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/profile", headers=auth(partner_token))
        assert resp.status_code == 200
        data = resp.json()
        assert data["role"] == "partner"
        assert data["email"] == "integ_partner@test.com"
        assert data["company_name"] == "Test Co"
        assert data["company_inn"] == "7701234567"
        assert data["avatar_url"] is None
        assert data["bio"] is None

    async def test_admin_profile_has_no_company(self, client: AsyncClient, admin_token):
        resp = await client.get("/api/v1/profile", headers=auth(admin_token))
        assert resp.status_code == 200
        data = resp.json()
        assert data["role"] == "admin"
        assert data["company_name"] is None
        assert data["company_inn"] is None
        assert data["region"] is None

    async def test_requires_auth(self, client: AsyncClient):
        resp = await client.get("/api/v1/profile")
        assert resp.status_code in (401, 403)


class TestPatchProfile:
    async def test_updates_and_trims(self, client: AsyncClient, partner_token):
        resp = await client.patch(
            "/api/v1/profile",
            json={
                "full_name": "  Иван Петров  ",
                "position": "  Директор  ",
                "phone": " +7 900 000-00-00 ",
                "bio": "  Помогаю с банкротством  ",
                "working_hours": " Пн–Пт, 9:00–18:00 ",
                "telegram": " @ivan ",
                "whatsapp": " +7 900 000-00-00 ",
            },
            headers=auth(partner_token),
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["full_name"] == "Иван Петров"
        assert data["position"] == "Директор"
        assert data["phone"] == "+7 900 000-00-00"
        assert data["bio"] == "Помогаю с банкротством"
        assert data["working_hours"] == "Пн–Пт, 9:00–18:00"
        assert data["telegram"] == "@ivan"

    async def test_partial_update_keeps_other_fields(self, client: AsyncClient, partner_token):
        await client.patch(
            "/api/v1/profile",
            json={"position": "Директор", "telegram": "@ivan"},
            headers=auth(partner_token),
        )
        resp = await client.patch(
            "/api/v1/profile",
            json={"phone": "+79001112233"},
            headers=auth(partner_token),
        )
        data = resp.json()
        assert data["phone"] == "+79001112233"
        assert data["position"] == "Директор"
        assert data["telegram"] == "@ivan"

    async def test_empty_string_clears_field(self, client: AsyncClient, partner_token):
        await client.patch("/api/v1/profile", json={"position": "Директор"}, headers=auth(partner_token))
        resp = await client.patch("/api/v1/profile", json={"position": ""}, headers=auth(partner_token))
        assert resp.status_code == 200
        assert resp.json()["position"] is None

    async def test_bio_too_long(self, client: AsyncClient, partner_token):
        resp = await client.patch(
            "/api/v1/profile",
            json={"bio": "я" * 501},
            headers=auth(partner_token),
        )
        assert resp.status_code == 422

    async def test_position_too_long(self, client: AsyncClient, partner_token):
        resp = await client.patch(
            "/api/v1/profile",
            json={"position": "я" * 121},
            headers=auth(partner_token),
        )
        assert resp.status_code == 422

    async def test_phone_too_long(self, client: AsyncClient, partner_token):
        resp = await client.patch(
            "/api/v1/profile",
            json={"phone": "9" * 31},
            headers=auth(partner_token),
        )
        assert resp.status_code == 422

    async def test_admin_can_edit_position(self, client: AsyncClient, admin_token):
        resp = await client.patch(
            "/api/v1/profile",
            json={"position": "Персональный администратор"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200
        assert resp.json()["position"] == "Персональный администратор"


class TestAvatarUpload:
    async def test_upload_png(self, client: AsyncClient, partner_token):
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("photo.png", PNG_BYTES, "image/png")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 200
        assert resp.json()["avatar_url"]

        upload.assert_awaited_once()
        data, s3_key, mime_type = upload.await_args.args
        assert data == PNG_BYTES
        assert s3_key.startswith("avatars/")
        assert s3_key.endswith(".png")
        assert mime_type == "image/png"

        profile = (await client.get("/api/v1/profile", headers=auth(partner_token))).json()
        assert profile["avatar_url"]

    async def test_upload_jpeg(self, client: AsyncClient, partner_token):
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("photo.jpg", JPEG_BYTES, "image/jpeg")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 200
        assert upload.await_args.args[1].endswith(".jpg")

    async def test_upload_webp(self, client: AsyncClient, partner_token):
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("photo.webp", WEBP_BYTES, "image/webp")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 200
        assert upload.await_args.args[1].endswith(".webp")

    async def test_type_detected_by_content_not_name(self, client: AsyncClient, partner_token):
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("avatar.png", JPEG_BYTES, "image/png")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 200
        assert upload.await_args.args[1].endswith(".jpg")

    async def test_rejects_unsupported_type(self, client: AsyncClient, partner_token):
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("doc.pdf", b"%PDF-1.4 test", "application/pdf")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 415
        upload.assert_not_awaited()

    async def test_rejects_oversized_file(self, client: AsyncClient, partner_token, monkeypatch):
        monkeypatch.setattr(avatar_service, "AVATAR_MAX_SIZE_BYTES", 32)
        with patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock) as upload:
            resp = await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("big.png", PNG_BYTES, "image/png")},
                headers=auth(partner_token),
            )
        assert resp.status_code == 413
        upload.assert_not_awaited()

    async def test_replaces_previous_avatar(self, client: AsyncClient, partner_token):
        with (
            patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock),
            patch.object(avatar_service, "delete_file_async", new_callable=AsyncMock) as delete,
        ):
            await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("first.png", PNG_BYTES, "image/png")},
                headers=auth(partner_token),
            )
            await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("second.jpg", JPEG_BYTES, "image/jpeg")},
                headers=auth(partner_token),
            )
        delete.assert_awaited_once()
        assert delete.await_args.args[0].endswith(".png")

    async def test_delete_avatar(self, client: AsyncClient, partner_token):
        with (
            patch.object(avatar_service, "upload_object_async", new_callable=AsyncMock),
            patch.object(avatar_service, "delete_file_async", new_callable=AsyncMock) as delete,
        ):
            await client.put(
                "/api/v1/profile/avatar",
                files={"file": ("photo.png", PNG_BYTES, "image/png")},
                headers=auth(partner_token),
            )
            resp = await client.delete("/api/v1/profile/avatar", headers=auth(partner_token))

        assert resp.status_code == 204
        delete.assert_awaited_once()
        profile = (await client.get("/api/v1/profile", headers=auth(partner_token))).json()
        assert profile["avatar_url"] is None
