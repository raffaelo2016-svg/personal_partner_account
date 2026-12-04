from datetime import date, datetime

from pydantic import BaseModel, Field, field_validator

from app.models.enums import ClientStatus, ClientType, DocumentPreparationMode
from app.services.status_catalog import normalize_status


class ClientCreate(BaseModel):
    type: ClientType
    document_preparation_mode: DocumentPreparationMode = DocumentPreparationMode.URITECH
    document_generation_data: dict[str, object] = Field(default_factory=dict)
    full_name: str = Field(min_length=1, max_length=255)
    date_of_birth: date | None = None
    passport_series: str | None = Field(None, max_length=4)
    passport_number: str | None = Field(None, max_length=6)
    passport_issue_date: date | None = None
    passport_issued_by: str | None = None
    registration_address: str | None = None
    inn: str | None = Field(None, max_length=12)
    snils: str | None = Field(None, max_length=14)
    phone: str | None = Field(None, max_length=20)
    email: str | None = Field(None, max_length=255)
    region: str | None = Field(None, max_length=100)
    arbitrage_court: str | None = Field(None, max_length=255)
    case_number: str | None = Field(None, max_length=50)


class ClientUpdate(BaseModel):
    type: ClientType | None = None
    document_preparation_mode: DocumentPreparationMode | None = None
    document_generation_data: dict[str, object] | None = None
    status: ClientStatus | None = None
    full_name: str | None = Field(None, max_length=255)
    date_of_birth: date | None = None
    passport_series: str | None = Field(None, max_length=4)
    passport_number: str | None = Field(None, max_length=6)
    passport_issue_date: date | None = None
    passport_issued_by: str | None = None
    registration_address: str | None = None
    inn: str | None = Field(None, max_length=12)
    snils: str | None = Field(None, max_length=14)
    phone: str | None = Field(None, max_length=20)
    email: str | None = Field(None, max_length=255)
    region: str | None = Field(None, max_length=100)
    arbitrage_court: str | None = Field(None, max_length=255)
    case_number: str | None = Field(None, max_length=50)
    court_procedure_date: date | None = None
    # Комментарий к смене статуса: причина прекращения или требования суда.
    # В модель клиента не пишется — уходит в ClientStatusLog.comment.
    comment: str | None = Field(None, max_length=2000)

    @field_validator("status", mode="before")
    @classmethod
    def _normalize_legacy_status(cls, value: object) -> object:
        """Старые коды статусов (documents_decision и др.) приводим к новым."""
        if isinstance(value, str):
            return normalize_status(value) or value
        return value


class ClientCardUpdate(BaseModel):
    """Данные карточки клиента, которые правит суперадминистратор.

    Отдельная схема от ``ClientUpdate``: в ней нет статуса и комментария,
    потому что статус меняется только через статус-машину, а анкета
    подготовки документов сохраняется своим маршрутом.
    """

    type: ClientType | None = None
    document_preparation_mode: DocumentPreparationMode | None = None
    full_name: str | None = Field(None, max_length=255)
    date_of_birth: date | None = None
    passport_series: str | None = Field(None, max_length=4)
    passport_number: str | None = Field(None, max_length=6)
    passport_issue_date: date | None = None
    passport_issued_by: str | None = None
    registration_address: str | None = None
    inn: str | None = Field(None, max_length=12)
    snils: str | None = Field(None, max_length=14)
    phone: str | None = Field(None, max_length=20)
    email: str | None = Field(None, max_length=255)
    region: str | None = Field(None, max_length=100)
    arbitrage_court: str | None = Field(None, max_length=255)
    case_number: str | None = Field(None, max_length=50)

    @field_validator("type", "document_preparation_mode")
    @classmethod
    def _reject_null_enum(cls, value):
        if value is None:
            raise ValueError("Значение обязательно")
        return value

    @field_validator("full_name")
    @classmethod
    def _validate_full_name(cls, value: str | None) -> str:
        normalized = (value or "").strip()
        if not normalized:
            raise ValueError("ФИО обязательно")
        return normalized


class ClientVerificationRead(BaseModel):
    checked_at: datetime
    checked_by_name: str | None = None
    comment: str | None = None


class ClientRead(BaseModel):
    id: str
    partner_id: str
    partner_name: str | None = None
    type: str
    document_preparation_mode: str
    document_generation_data: dict[str, object] = Field(default_factory=dict)
    status: str
    full_name: str
    date_of_birth: date | None = None
    passport_series: str | None = None
    passport_number: str | None = None
    passport_issue_date: date | None = None
    passport_issued_by: str | None = None
    registration_address: str | None = None
    inn: str | None = None
    snils: str | None = None
    phone: str | None = None
    email: str | None = None
    region: str | None = None
    arbitrage_court: str | None = None
    case_number: str | None = None
    court_procedure_date: date | None = None
    # Арбитражный управляющий: id выбранной записи справочника и её ФИО.
    # Пустое значение интерфейс показывает как «Не назначен».
    arbitration_manager_id: str | None = None
    arbitration_manager_name: str | None = None
    court_fee_per_client: int | None = None
    bitrix_sync_status: str = "not_scheduled"
    bitrix_sync_error_code: str | None = None
    bitrix_contact_id: str | None = None
    bitrix_deal_id: str | None = None
    bitrix_sync_requested_at: datetime | None = None
    bitrix_synced_at: datetime | None = None
    verification: ClientVerificationRead | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ClientStats(BaseModel):
    total: int
    before_court: int
    in_court: int
    completed: int
    new_this_week: int
