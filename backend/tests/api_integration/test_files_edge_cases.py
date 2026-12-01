"""Files: list, edge cases."""

from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient

from tests.api_integration.conftest import auth, create_client


class TestFilesEdgeCases:
    async def test_list_files_empty(self, client: AsyncClient, partner_token):
        c = await create_client(client, partner_token)
        resp = await client.get(
            "/api/v1/files",
            params={"client_id": c["id"]},
            headers=auth(partner_token),
        )
        assert resp.status_code == 200
        assert resp.json() == []

    async def test_get_nonexistent_file(self, client: AsyncClient, partner_token):
        resp = await client.get(
            "/api/v1/files/00000000-0000-0000-0000-000000000000",
            headers=auth(partner_token),
        )
        assert resp.status_code == 404

    async def test_upload_wrong_extension(self, client: AsyncClient, partner_token):
        c = await create_client(client, partner_token)
        resp = await client.post(
            "/api/v1/upload",
            params={"client_id": c["id"]},
            files={"file": ("virus.exe", b"data", "application/octet-stream")},
            headers=auth(partner_token),
        )
        assert resp.status_code in (400, 415, 422)

    @pytest.mark.parametrize("content_type", ["application/octet-stream", ""])
    @patch("app.api.files.upload_file_async", new_callable=AsyncMock)
    @patch("app.api.files.get_presigned_url_async", new_callable=AsyncMock)
    async def test_upload_when_phone_sends_no_mime(
        self, mock_url, mock_upload, content_type, client: AsyncClient, partner_token
    ):
        """Телефон отдаёт файл без типа — принимаем по расширению и сигнатуре."""
        mock_upload.return_value = "uploads/test-uuid.pdf"
        mock_url.return_value = "https://s3.example.com/uploads/test-uuid.pdf"
        c = await create_client(client, partner_token)

        resp = await client.post(
            "/api/v1/upload",
            params={"client_id": c["id"]},
            files={"file": ("паспорт.pdf", b"%PDF-1.4 scan", content_type)},
            headers=auth(partner_token),
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()["mime_type"] == "application/pdf"
        assert mock_upload.call_args.args[2] == "application/pdf"

    @patch("app.api.files.upload_file_async", new_callable=AsyncMock)
    @patch("app.api.files.get_presigned_url_async", new_callable=AsyncMock)
    async def test_upload_photo_when_phone_sends_no_mime(
        self, mock_url, mock_upload, client: AsyncClient, partner_token
    ):
        mock_upload.return_value = "uploads/test-uuid.jpg"
        mock_url.return_value = "https://s3.example.com/uploads/test-uuid.jpg"
        c = await create_client(client, partner_token)

        resp = await client.post(
            "/api/v1/upload",
            params={"client_id": c["id"]},
            files={"file": ("photo.jpg", b"\xff\xd8\xff\xe0photo", "application/octet-stream")},
            headers=auth(partner_token),
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()["mime_type"] == "image/jpeg"

    async def test_upload_wrong_mime_still_rejected(self, client: AsyncClient, partner_token):
        c = await create_client(client, partner_token)
        resp = await client.post(
            "/api/v1/upload",
            params={"client_id": c["id"]},
            files={"file": ("паспорт.pdf", b"%PDF-1.4 scan", "text/plain")},
            headers=auth(partner_token),
        )
        assert resp.status_code == 415
