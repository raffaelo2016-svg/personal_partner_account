import json
from pathlib import Path
from uuid import UUID

from pydantic_settings import BaseSettings

_INSECURE_DEFAULTS = {
    "SECRET_KEY": "change-me-to-random-64-char-string",
    "DB_PASSWORD": "secret",
    "S3_ACCESS_KEY": "minioadmin",
    "S3_SECRET_KEY": "minioadmin",
}


class Settings(BaseSettings):
    TEAM_ENABLED: bool = False
    TEAM_EXCLUDED_USER_IDS: frozenset[UUID] = frozenset()
    TEAM_PUSH_PUBLIC: str = ""
    TEAM_PUSH_PUBLIC_FILE: str = ""
    TEAM_PUSH_PRIVATE: str = ""
    TEAM_PUSH_CONTACT: str = ""

    DATABASE_URL: str = "postgresql+asyncpg://app:secret@localhost:5432/partner_cabinet"
    DB_PASSWORD: str = "secret"

    REDIS_URL: str = "redis://localhost:6379/0"

    SECRET_KEY: str = "change-me-to-random-64-char-string"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    S3_ENDPOINT: str = "http://localhost:9000"
    # Публичный base-URL для presigned-ссылок (чтобы в ответе SPA не было
    # internal docker-хоста типа minio:9000). Пусто = fallback на S3_ENDPOINT.
    S3_PUBLIC_ENDPOINT: str = ""
    S3_ACCESS_KEY: str = "minioadmin"
    S3_SECRET_KEY: str = "minioadmin"
    S3_BUCKET: str = "partner-cabinet"

    CORS_ORIGINS: str = '["http://localhost:5173"]'

    ALLOWED_HOSTS: str = '["localhost","127.0.0.1"]'

    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"
    COOKIE_DOMAIN: str | None = None

    LOG_LEVEL: str = "INFO"

    OPENAI_API_KEY: str = ""

    YOOKASSA_SHOP_ID: str = ""
    YOOKASSA_SECRET_KEY: str = ""
    YOOKASSA_RETURN_URL: str = "http://localhost:5173/dashboard/finance/court-fees"

    YANDEX_CAPTCHA_SECRET_KEY: str = ""

    # Password recovery email. RESEND_API_KEY / SMTP_PASSWORD must only be
    # provided through the environment; empty credentials disable delivery.
    PUBLIC_APP_URL: str = "http://localhost:5173"
    RESEND_API_KEY: str = ""
    RESEND_FROM_EMAIL: str = ""
    SMTP_HOST: str = ""
    SMTP_PORT: int = 465
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_USE_SSL: bool = True
    SMTP_USE_STARTTLS: bool = False
    # Путь к PEM-файлу с корневыми сертификатами. Пусто — использовать certifi.
    SMTP_CA_BUNDLE: str = ""
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30

    # Агентская программа: ставка за клиента, дошедшего до процедуры (в копейках).
    AGENT_ACCRUAL_RATE: int = 100_000
    # Временное переопределение реферальной ссылки для отдельных агентов:
    # {"КОД": "https://..."}. Остальным ссылка собирается из PUBLIC_APP_URL.
    # В переопределённой ссылке должен остаться ?agent=КОД, иначе регистрации
    # не привяжутся к агенту.
    AGENT_REFERRAL_OVERRIDES: str = "{}"

    # ── API интеграции с «Юритех Дело» (передача клиентов) ──────────
    INTEGRATION_API_VERSION: str = "1"
    INTEGRATION_SOURCE_INSTANCE_ID: str = "lkp-prod"
    INTEGRATION_SCOPE_ID: str = "uriteh-clients-v1"
    INTEGRATION_DATASET_EPOCH: str = "epoch-1"
    INTEGRATION_DEFAULT_PAGE_SIZE: int = 500
    INTEGRATION_MAX_PAGE_SIZE: int = 1000
    INTEGRATION_MAX_BATCH_IDS: int = 100
    INTEGRATION_CHANGE_RETENTION_DAYS: int = 90
    INTEGRATION_PAGE_CURSOR_TTL_HOURS: int = 24
    INTEGRATION_RATE_LIMIT_PER_MINUTE: int = 300
    INTEGRATION_TOKEN_TTL_SECONDS: int = 3600
    INTEGRATION_SNAPSHOT_TTL_DAYS: int = 7

    # Bitrix24 OAuth integration. Tokens are stored encrypted in PostgreSQL;
    # the local application's credentials stay only in the server environment.
    BITRIX_CLIENT_ENDPOINT: str = ""
    BITRIX_ACCESS_TOKEN: str = ""
    BITRIX_CLIENT_ID: str = ""
    BITRIX_CLIENT_SECRET: str = ""
    BITRIX_SMART_PROCESS_ENTITY_TYPE_ID: int = 1070
    # Clients already in court go to the Arbitration deal pipeline.
    BITRIX_DEAL_CATEGORY_ID: int = 3
    # Clients transferred before filing go to the Support department pipeline.
    BITRIX_SUPPORT_DEAL_CATEGORY_ID: int = 7
    BITRIX_SUPPORT_DEAL_STAGE_ID: str = "C7:UC_X16U4C"
    # Deals created manually in the arbitration pipeline are linked to the
    # cabinet client that already owns the same case number and parked here.
    BITRIX_DUPLICATE_DEAL_STAGE_ID: str = "C3:3"
    BITRIX_ALLOWED_DOMAIN: str = "bitrix.uriteh.ru"
    BITRIX_TOKEN_ENCRYPTION_KEY: str = ""
    BITRIX_OUTBOX_BATCH_SIZE: int = 25
    BITRIX_OUTBOX_MAX_ATTEMPTS: int = 8
    BITRIX_RETRY_BASE_SECONDS: int = 30
    BITRIX_RETRY_MAX_SECONDS: int = 3600
    BITRIX_PROCESSING_STALE_MINUTES: int = 15
    BITRIX_RECONCILE_AFTER_HOURS: int = 24
    # Приёмная сторона интеграции «Битрикс24 -> ЛКП». Шлюз ЮРИТЕХ присылает
    # задачи и забирает изменения статусов по токену из заголовка
    # X-Integration-Token. Пустой токен = приём выключен (503), а не «пускаем всех».
    BITRIX_INTEGRATION_TOKEN: str = ""
    BITRIX_INTEGRATION_RATE_LIMIT: str = "600/minute"
    # Публичный адрес кабинета: из него собираются ссылки в уведомлениях.
    BITRIX_INTEGRATION_LINK_BASE: str = "/dashboard/tasks"

    BITRIX_CHAT_SUPPORT_USER_IDS: str = "[]"
    BITRIX_CHAT_PROVISION_BATCH_SIZE: int = 25
    BITRIX_CHAT_EXCLUDED_PARTNER_TERMS: str = (
        '["агейчик","протацкая","ифнс","федеральная налоговая служба","косточкина"]'
    )

    ENVIRONMENT: str = "development"

    @property
    def cors_origins_list(self) -> list[str]:
        try:
            value = json.loads(self.CORS_ORIGINS)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"CORS_ORIGINS is not valid JSON: {err}") from err
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise RuntimeError("CORS_ORIGINS must be a JSON list of strings")
        if self.ENVIRONMENT in ("production", "staging") and "*" in value:
            raise RuntimeError("CORS wildcard '*' is not allowed in production/staging")
        return value

    @property
    def allowed_hosts_list(self) -> list[str]:
        try:
            value = json.loads(self.ALLOWED_HOSTS)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"ALLOWED_HOSTS is not valid JSON: {err}") from err
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise RuntimeError("ALLOWED_HOSTS must be a JSON list of strings")
        if self.ENVIRONMENT in ("production", "staging") and "*" in value:
            raise RuntimeError("ALLOWED_HOSTS wildcard '*' is not allowed in production/staging")
        return value

    @property
    def bitrix_chat_support_user_ids(self) -> list[int]:
        try:
            value = json.loads(self.BITRIX_CHAT_SUPPORT_USER_IDS)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"BITRIX_CHAT_SUPPORT_USER_IDS is not valid JSON: {err}") from err
        if not isinstance(value, list) or not all(
            isinstance(user_id, int) and not isinstance(user_id, bool) and user_id > 0 for user_id in value
        ):
            raise RuntimeError("BITRIX_CHAT_SUPPORT_USER_IDS must be a JSON list of positive integers")
        return value

    @property
    def bitrix_chat_excluded_partner_terms(self) -> tuple[str, ...]:
        try:
            value = json.loads(self.BITRIX_CHAT_EXCLUDED_PARTNER_TERMS)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"BITRIX_CHAT_EXCLUDED_PARTNER_TERMS is not valid JSON: {err}") from err
        if not isinstance(value, list) or not all(isinstance(item, str) and item.strip() for item in value):
            raise RuntimeError("BITRIX_CHAT_EXCLUDED_PARTNER_TERMS must be a JSON list of non-empty strings")
        return tuple(item.strip().casefold() for item in value)

    @property
    def agent_referral_overrides(self) -> dict[str, str]:
        """Точечные ссылки агентов: код агента (в верхнем регистре) -> URL."""
        try:
            value = json.loads(self.AGENT_REFERRAL_OVERRIDES)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"AGENT_REFERRAL_OVERRIDES is not valid JSON: {err}") from err
        if not isinstance(value, dict):
            raise RuntimeError("AGENT_REFERRAL_OVERRIDES must be a JSON object of {agent_code: url}")
        overrides: dict[str, str] = {}
        for code, link in value.items():
            if not isinstance(code, str) or not code.strip():
                raise RuntimeError("AGENT_REFERRAL_OVERRIDES keys must be non-empty agent codes")
            if not isinstance(link, str) or not link.strip():
                raise RuntimeError("AGENT_REFERRAL_OVERRIDES values must be non-empty URLs")
            url = link.strip()
            if not url.startswith(("http://", "https://")):
                raise RuntimeError("AGENT_REFERRAL_OVERRIDES values must be absolute http(s) URLs")
            overrides[code.strip().upper()] = url
        return overrides

    @property
    def sync_database_url(self) -> str:
        """URL with psycopg2 driver for Alembic migrations."""
        return self.DATABASE_URL.replace("+asyncpg", "+psycopg2")

    def validate_production_secrets(self) -> None:
        if self.ENVIRONMENT not in ("production", "staging"):
            return
        for field, insecure_value in _INSECURE_DEFAULTS.items():
            if getattr(self, field) == insecure_value:
                raise RuntimeError(
                    f"Insecure default for {field} in {self.ENVIRONMENT}. "
                    f"Set {field} via environment variable or .env file."
                )
        if not self.COOKIE_SECURE:
            raise RuntimeError(f"COOKIE_SECURE must be true in {self.ENVIRONMENT} (HTTPS-only cookies).")

    model_config = {"env_file": ".env", "extra": "ignore"}


settings = Settings()
settings.validate_production_secrets()
if settings.TEAM_ENABLED and settings.TEAM_PUSH_PUBLIC_FILE:
    settings.TEAM_PUSH_PUBLIC = Path(settings.TEAM_PUSH_PUBLIC_FILE).read_text().strip()
    if len(settings.TEAM_PUSH_PUBLIC) != 87:
        raise RuntimeError("Invalid team push public key")
# Fail fast on bad CORS_ORIGINS / ALLOWED_HOSTS — parse once at boot.
_ = settings.cors_origins_list
_ = settings.allowed_hosts_list
_ = settings.bitrix_chat_support_user_ids
_ = settings.agent_referral_overrides
