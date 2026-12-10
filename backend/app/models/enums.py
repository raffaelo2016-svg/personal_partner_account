from enum import StrEnum


class UserRole(StrEnum):
    PARTNER = "partner"
    ADMIN = "admin"
    SUPER_ADMIN = "super_admin"
    AGENT = "agent"


class ClientType(StrEnum):
    BEFORE_COURT = "before_court"
    IN_COURT = "in_court"


class DocumentPreparationMode(StrEnum):
    URITECH = "uritech"
    PARTNER = "partner"


class ClientStage(StrEnum):
    """Этап дела. Вычисляется из статуса, в базе отдельного поля нет."""

    BEFORE_COURT = "before_court"
    COURT = "court"
    RESTRUCTURING = "restructuring"
    REALIZATION = "realization"
    COMPLETED = "completed"


class ClientStatus(StrEnum):
    """25 бизнес-статусов клиента, порядок — как в docs/STATUSES_17.md.

    Код ``waiting_hearing`` сохранён с прежних времён: изменилась только
    подпись («Назначено заседание»), поэтому старые записи в базе живут.
    Коды ``restructuring`` и ``realization`` вернулись 03.12.2026 как статусы
    «процедура введена» внутри одноимённых этапов. Старым кодом из оборота
    выведен только ``documents_decision`` — см. ``LEGACY_STATUS_ALIASES``
    в ``app/services/status_catalog.py``.
    """

    DOCUMENTS_COLLECTION = "documents_collection"
    DOCUMENTS_FORMATION = "documents_formation"
    SENT_TO_COURT = "sent_to_court"
    # ВНС — отдельная пометка этапа «До суда», ставится вручную (10.12.2026).
    VNS = "vns"
    CASE_NUMBER_ASSIGNED = "case_number_assigned"
    LEFT_WITHOUT_MOTION = "left_without_motion"
    APPLICATION_RETURNED = "application_returned"
    WAITING_HEARING = "waiting_hearing"
    HEARING_POSTPONED = "hearing_postponed"
    LOCAL_SETTLEMENT = "local_settlement"
    PROCEEDINGS_TERMINATED = "proceedings_terminated"
    RESTRUCTURING = "restructuring"
    CREDITORS_PLANS_APPROVED = "creditors_plans_approved"
    PLAN_APPROVED_BY_COURT = "plan_approved_by_court"
    PLAN_EXECUTION = "plan_execution"
    CREDITORS_TO_REALIZATION = "creditors_to_realization"
    REALIZATION = "realization"
    EXCLUDED_FROM_MASS = "excluded_from_mass"
    AUCTION = "auction"
    # Другой управляющий: ждём назначения своего — дело ещё в работе.
    OTHER_AU_WAITING = "other_au_waiting"
    # Завершающие статусы этапа «Завершено».
    COMPLETED = "completed"
    OTHER_AU_FINISHED = "other_au_finished"
    CLIENT_REFUSED = "client_refused"
    DUPLICATE = "duplicate"
    WRONGLY_ADDED = "wrongly_added"


class TaskStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    OVERDUE = "overdue"


class TaskPriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class PartnerStatus(StrEnum):
    PENDING = "pending"
    ACTIVE = "active"
    BLOCKED = "blocked"


class CourtFeeStatus(StrEnum):
    UNPAID = "unpaid"
    PAID = "paid"
    OVERDUE = "overdue"


class TransactionStatus(StrEnum):
    PENDING = "pending"
    COMPLETED = "completed"
    FAILED = "failed"
