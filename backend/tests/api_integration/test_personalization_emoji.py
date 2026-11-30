"""Кастомные эмодзи: каталог чата и управление в админке.

S3 подменяется моками: сеть и MinIO в тестах не нужны. Presigned-ссылки
boto3 генерирует офлайн, поэтому их проверяем как обычные строки.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient

from app.services import emoji_service
from tests.api_integration.conftest import auth

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
WEBP_BYTES = b"RIFF" + (64).to_bytes(4, "little") + b"WEBP" + b"\x00" * 64
GIF_BYTES = b"GIF89a" + b"\x00" * 64
PDF_BYTES = b"%PDF-1.4 not an emoji"


@pytest.fixture(autouse=True)
def s3_mock():
    """Ни один тест не должен ходить в S3."""
    with (
        patch.object(emoji_service, "upload_object_async", new_callable=AsyncMock) as upload,
        patch.object(emoji_service, "delete_file_async", new_callable=AsyncMock) as delete,
    ):
        yield SimpleNamespace(upload=upload, delete=delete)


async def _upload(
    client: AsyncClient,
    token: str,
    *,
    name: str = "Огонь",
    code: str | None = None,
    data: bytes = PNG_BYTES,
    filename: str = "emoji.png",
    content_type: str = "image/png",
):
    form = {"name": name}
    if code is not None:
        form["code"] = code
    return await client.post(
        "/api/v1/admin/emoji",
        files={"file": (filename, data, content_type)},
        data=form,
        headers=auth(token),
    )


async def _create(client: AsyncClient, token: str, *, name: str, code: str | None = None) -> dict:
    resp = await _upload(client, token, name=name, code=code)
    assert resp.status_code == 201, resp.text
    return resp.json()


class TestEmojiCatalog:
    async def test_requires_auth(self, client: AsyncClient):
        resp = await client.get("/api/v1/emoji")
        assert resp.status_code in (401, 403)

    async def test_partner_sees_only_active(self, client: AsyncClient, admin_token, partner_token):
        first = await _create(client, admin_token, name="Огонь", code="fire")
        second = await _create(client, admin_token, name="Сердце", code="heart")

        resp = await client.patch(
            f"/api/v1/admin/emoji/{second['id']}",
            json={"is_active": False},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200

        resp = await client.get("/api/v1/emoji", headers=auth(partner_token))
        assert resp.status_code == 200
        items = resp.json()
        assert [item["code"] for item in items] == ["fire"]
        assert items[0]["id"] == first["id"]
        assert items[0]["url"].startswith("http")

    async def test_order_by_sort_order(self, client: AsyncClient, admin_token, partner_token):
        first = await _create(client, admin_token, name="Первый")
        second = await _create(client, admin_token, name="Второй")
        third = await _create(client, admin_token, name="Третий")

        for item, order in ((first, 2), (second, 0), (third, 1)):
            resp = await client.patch(
                f"/api/v1/admin/emoji/{item['id']}",
                json={"sort_order": order},
                headers=auth(admin_token),
            )
            assert resp.status_code == 200

        items = (await client.get("/api/v1/emoji", headers=auth(partner_token))).json()
        assert [item["id"] for item in items] == [second["id"], third["id"], first["id"]]

    async def test_order_by_name_when_sort_equal(self, client: AsyncClient, admin_token, partner_token):
        for name in ("Beta", "Alpha", "Gamma"):
            await _create(client, admin_token, name=name)

        items = (await client.get("/api/v1/emoji", headers=auth(partner_token))).json()
        assert [item["name"] for item in items] == ["Alpha", "Beta", "Gamma"]

    async def test_empty_catalog(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/emoji", headers=auth(partner_token))
        assert resp.status_code == 200
        assert resp.json() == []


class TestAdminList:
    async def test_partner_forbidden(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/admin/emoji", headers=auth(partner_token))
        assert resp.status_code == 403

    async def test_lists_inactive_with_service_fields(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь", code="fire")
        await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"is_active": False, "sort_order": 7},
            headers=auth(admin_token),
        )

        resp = await client.get("/api/v1/admin/emoji", headers=auth(admin_token))
        assert resp.status_code == 200
        [admin_item] = resp.json()
        assert admin_item["id"] == item["id"]
        assert admin_item["code"] == "fire"
        assert admin_item["name"] == "Огонь"
        assert admin_item["is_active"] is False
        assert admin_item["sort_order"] == 7
        assert admin_item["size"] == len(PNG_BYTES)
        assert admin_item["mime_type"] == "image/png"
        assert admin_item["url"].startswith("http")
        assert admin_item["created_at"]


class TestUpload:
    async def test_upload_png(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, name="Огонь")
        assert resp.status_code == 201, resp.text
        item = resp.json()

        assert item["code"] == "ogon"  # транслитерация названия
        assert item["name"] == "Огонь"
        assert item["size"] == len(PNG_BYTES)
        assert item["mime_type"] == "image/png"
        assert item["is_active"] is True
        assert item["sort_order"] == 0

        s3_mock.upload.assert_awaited_once()
        data, s3_key, mime_type = s3_mock.upload.await_args.args
        assert data == PNG_BYTES
        assert s3_key.startswith("emoji/")
        assert s3_key.endswith(".png")
        assert mime_type == "image/png"

    async def test_upload_webp(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, data=WEBP_BYTES, filename="emoji.webp")
        assert resp.status_code == 201, resp.text
        assert resp.json()["mime_type"] == "image/webp"
        assert s3_mock.upload.await_args.args[1].endswith(".webp")

    async def test_upload_gif(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, data=GIF_BYTES, filename="emoji.gif")
        assert resp.status_code == 201, resp.text
        assert resp.json()["mime_type"] == "image/gif"
        assert s3_mock.upload.await_args.args[1].endswith(".gif")

    async def test_type_from_content_not_filename(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(
            client,
            admin_token,
            data=GIF_BYTES,
            filename="emoji.png",
            content_type="image/png",
        )
        assert resp.status_code == 201, resp.text
        assert s3_mock.upload.await_args.args[1].endswith(".gif")

    async def test_explicit_code_is_normalized(self, client: AsyncClient, admin_token):
        resp = await _upload(client, admin_token, name="Сердце", code="Love_Heart")
        assert resp.status_code == 201, resp.text
        assert resp.json()["code"] == "love_heart"

    async def test_invalid_code_rejected(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, code="плохой код")
        assert resp.status_code == 400
        assert resp.json()["code"] == "BAD_REQUEST"
        s3_mock.upload.assert_not_awaited()

    async def test_code_too_long_rejected(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, code="a" * 33)
        assert resp.status_code == 400
        s3_mock.upload.assert_not_awaited()

    async def test_duplicate_code(self, client: AsyncClient, admin_token, s3_mock):
        await _create(client, admin_token, name="Огонь", code="fire")
        s3_mock.upload.reset_mock()

        resp = await _upload(client, admin_token, name="Пламя", code="fire")
        assert resp.status_code == 409
        assert resp.json()["code"] == "DUPLICATE_EMOJI_CODE"
        s3_mock.upload.assert_not_awaited()

        items = (await client.get("/api/v1/admin/emoji", headers=auth(admin_token))).json()
        assert len(items) == 1

    async def test_auto_code_fallback(self, client: AsyncClient, admin_token):
        first = await _create(client, admin_token, name="🔥🔥")
        second = await _create(client, admin_token, name="🔥🔥")
        assert first["code"] == "emoji_1"
        assert second["code"] == "emoji_2"

    async def test_auto_code_avoids_taken_slug(self, client: AsyncClient, admin_token):
        await _create(client, admin_token, name="Огонь", code="ogon")
        resp = await _upload(client, admin_token, name="Огонь")
        assert resp.status_code == 201, resp.text
        assert resp.json()["code"] == "emoji_1"

    async def test_rejects_unsupported_type(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, data=PDF_BYTES, filename="doc.pdf", content_type="application/pdf")
        assert resp.status_code == 415
        assert resp.json()["code"] == "UNSUPPORTED_FILE_TYPE"
        s3_mock.upload.assert_not_awaited()

    async def test_rejects_oversized_file(self, client: AsyncClient, admin_token, s3_mock):
        oversized = PNG_BYTES + b"\x00" * emoji_service.EMOJI_MAX_SIZE_BYTES
        resp = await _upload(client, admin_token, data=oversized)
        assert resp.status_code == 413
        assert resp.json()["code"] == "FILE_TOO_LARGE"
        s3_mock.upload.assert_not_awaited()

    async def test_accepts_exact_max_size(self, client: AsyncClient, admin_token):
        data = PNG_BYTES + b"\x00" * (emoji_service.EMOJI_MAX_SIZE_BYTES - len(PNG_BYTES))
        assert len(data) == emoji_service.EMOJI_MAX_SIZE_BYTES

        resp = await _upload(client, admin_token, data=data)
        assert resp.status_code == 201, resp.text
        assert resp.json()["size"] == emoji_service.EMOJI_MAX_SIZE_BYTES

    async def test_rejects_too_short_name(self, client: AsyncClient, admin_token, s3_mock):
        resp = await _upload(client, admin_token, name="x")
        assert resp.status_code == 400
        s3_mock.upload.assert_not_awaited()

    async def test_trims_name(self, client: AsyncClient, admin_token):
        resp = await _upload(client, admin_token, name="  Огонь   сердце  ")
        assert resp.status_code == 201, resp.text
        assert resp.json()["name"] == "Огонь сердце"

    async def test_partner_forbidden(self, client: AsyncClient, partner_token, s3_mock):
        resp = await _upload(client, partner_token)
        assert resp.status_code == 403
        s3_mock.upload.assert_not_awaited()


class TestUpdate:
    async def test_updates_fields(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь", code="fire")

        resp = await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"name": "Пламя", "code": "flame", "is_active": False, "sort_order": 5},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        updated = resp.json()
        assert updated["name"] == "Пламя"
        assert updated["code"] == "flame"
        assert updated["is_active"] is False
        assert updated["sort_order"] == 5

        listed = (await client.get("/api/v1/admin/emoji", headers=auth(admin_token))).json()
        assert [(i["code"], i["name"]) for i in listed] == [("flame", "Пламя")]

    async def test_partial_update_keeps_other_fields(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь", code="fire")
        await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"sort_order": 3},
            headers=auth(admin_token),
        )

        resp = await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"name": "Пламя"},
            headers=auth(admin_token),
        )
        updated = resp.json()
        assert updated["name"] == "Пламя"
        assert updated["code"] == "fire"
        assert updated["sort_order"] == 3

    async def test_duplicate_code(self, client: AsyncClient, admin_token):
        await _create(client, admin_token, name="Огонь", code="fire")
        second = await _create(client, admin_token, name="Сердце", code="heart")

        resp = await client.patch(
            f"/api/v1/admin/emoji/{second['id']}",
            json={"code": "fire"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 409

    async def test_same_code_is_not_a_conflict(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь", code="fire")
        resp = await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"code": "fire", "name": "Пламя"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200

    async def test_invalid_name(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь")
        resp = await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"name": "x"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 400

    async def test_unknown_id(self, client: AsyncClient, admin_token):
        resp = await client.patch(
            f"/api/v1/admin/emoji/{uuid.uuid4()}",
            json={"name": "Пламя"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 404

    async def test_partner_forbidden(self, client: AsyncClient, admin_token, partner_token):
        item = await _create(client, admin_token, name="Огонь")
        resp = await client.patch(
            f"/api/v1/admin/emoji/{item['id']}",
            json={"name": "Пламя"},
            headers=auth(partner_token),
        )
        assert resp.status_code == 403


class TestDelete:
    async def test_deletes_row_and_object(self, client: AsyncClient, admin_token, partner_token, s3_mock):
        item = await _create(client, admin_token, name="Огонь", code="fire")
        s3_key = s3_mock.upload.await_args.args[1]

        resp = await client.delete(f"/api/v1/admin/emoji/{item['id']}", headers=auth(admin_token))
        assert resp.status_code == 204
        s3_mock.delete.assert_awaited_once_with(s3_key)

        assert (await client.get("/api/v1/admin/emoji", headers=auth(admin_token))).json() == []
        assert (await client.get("/api/v1/emoji", headers=auth(partner_token))).json() == []

    async def test_second_delete_is_not_found(self, client: AsyncClient, admin_token):
        item = await _create(client, admin_token, name="Огонь")
        assert (await client.delete(f"/api/v1/admin/emoji/{item['id']}", headers=auth(admin_token))).status_code == 204

        resp = await client.delete(f"/api/v1/admin/emoji/{item['id']}", headers=auth(admin_token))
        assert resp.status_code == 404

    async def test_partner_forbidden(self, client: AsyncClient, admin_token, partner_token):
        item = await _create(client, admin_token, name="Огонь")
        resp = await client.delete(f"/api/v1/admin/emoji/{item['id']}", headers=auth(partner_token))
        assert resp.status_code == 403
        assert len((await client.get("/api/v1/admin/emoji", headers=auth(admin_token))).json()) == 1

    async def test_s3_failure_does_not_block_delete(self, client: AsyncClient, admin_token, s3_mock):
        item = await _create(client, admin_token, name="Огонь")
        s3_mock.delete.side_effect = RuntimeError("S3 is down")

        resp = await client.delete(f"/api/v1/admin/emoji/{item['id']}", headers=auth(admin_token))
        assert resp.status_code == 204
        assert (await client.get("/api/v1/admin/emoji", headers=auth(admin_token))).json() == []
