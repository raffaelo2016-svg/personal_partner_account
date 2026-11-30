"""Юнит-тесты аватара и схемы профиля — без БД и S3."""

import pytest
from pydantic import ValidationError

from app.schemas.profile import ProfileUpdate
from app.services.avatar_service import avatar_key_for, build_avatar_url, detect_avatar_type

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
WEBP = b"RIFF" + (16).to_bytes(4, "little") + b"WEBP" + b"\x00" * 16


class TestAvatarDetection:
    @pytest.mark.parametrize(
        ("data", "expected"),
        [
            (PNG, (".png", "image/png")),
            (JPEG, (".jpg", "image/jpeg")),
            (WEBP, (".webp", "image/webp")),
        ],
    )
    def test_supported_formats(self, data, expected):
        assert detect_avatar_type(data) == expected

    @pytest.mark.parametrize(
        "data",
        [
            b"",
            b"%PDF-1.4",
            b"GIF89a" + b"\x00" * 16,
            b"RIFF" + (16).to_bytes(4, "little") + b"AVI " + b"\x00" * 16,
        ],
    )
    def test_rejected_formats(self, data):
        assert detect_avatar_type(data) is None

    def test_key_layout(self):
        key = avatar_key_for("11111111-1111-1111-1111-111111111111", ".jpg")
        assert key.startswith("avatars/11111111-1111-1111-1111-111111111111/")
        assert key.endswith(".jpg")

    def test_url_is_none_without_key(self):
        assert build_avatar_url(None) is None
        assert build_avatar_url("") is None


class TestProfileSchema:
    def test_trims_and_clears(self):
        data = ProfileUpdate.model_validate({"position": "  Директор  ", "phone": "   ", "telegram": " @user "})
        assert data.position == "Директор"
        assert data.phone is None
        assert data.telegram == "@user"

    def test_exclude_unset_keeps_only_sent_fields(self):
        data = ProfileUpdate.model_validate({"bio": "текст"})
        assert data.model_dump(exclude_unset=True) == {"bio": "текст"}

    def test_bio_limit(self):
        with pytest.raises(ValidationError):
            ProfileUpdate.model_validate({"bio": "я" * 501})

    def test_position_limit(self):
        with pytest.raises(ValidationError):
            ProfileUpdate.model_validate({"position": "я" * 121})

    def test_working_hours_limit(self):
        with pytest.raises(ValidationError):
            ProfileUpdate.model_validate({"working_hours": "я" * 121})

    def test_telegram_limit(self):
        with pytest.raises(ValidationError):
            ProfileUpdate.model_validate({"telegram": "я" * 121})

    def test_full_name_limit(self):
        with pytest.raises(ValidationError):
            ProfileUpdate.model_validate({"full_name": "я" * 256})
