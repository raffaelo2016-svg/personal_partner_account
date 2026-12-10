"""Единый справочник бизнес-статусов клиента: 25 статусов и 5 этапов.

Источник истины — ``docs/STATUSES_17.md`` (решение от 02.12.2026). Порядок,
подписи, этапы, пометки, обязательные поля и правила переходов живут только
здесь, чтобы в коде не появилось второй правды.

Ключи справочников — ``ClientStatus``/``ClientStage``. Оба класса наследуются
от ``str``, поэтому поиск по обычной строке из базы (``STATUS_LABELS.get(
client.status)``) работает без преобразований.
"""

from app.models.enums import ClientStage, ClientStatus

# Порядок таблицы статусов (1..25): он же порядок в выпадающих списках,
# в аналитике и в линейном прогрессе.
STATUS_ORDER: list[ClientStatus] = [
    ClientStatus.DOCUMENTS_COLLECTION,
    ClientStatus.DOCUMENTS_FORMATION,
    ClientStatus.SENT_TO_COURT,
    ClientStatus.VNS,
    ClientStatus.CASE_NUMBER_ASSIGNED,
    ClientStatus.LEFT_WITHOUT_MOTION,
    ClientStatus.APPLICATION_RETURNED,
    ClientStatus.WAITING_HEARING,
    ClientStatus.HEARING_POSTPONED,
    ClientStatus.LOCAL_SETTLEMENT,
    ClientStatus.PROCEEDINGS_TERMINATED,
    ClientStatus.OTHER_AU_WAITING,
    ClientStatus.RESTRUCTURING,
    ClientStatus.CREDITORS_PLANS_APPROVED,
    ClientStatus.PLAN_APPROVED_BY_COURT,
    ClientStatus.PLAN_EXECUTION,
    ClientStatus.CREDITORS_TO_REALIZATION,
    ClientStatus.REALIZATION,
    ClientStatus.EXCLUDED_FROM_MASS,
    ClientStatus.AUCTION,
    ClientStatus.COMPLETED,
    ClientStatus.OTHER_AU_FINISHED,
    ClientStatus.CLIENT_REFUSED,
    ClientStatus.DUPLICATE,
    ClientStatus.WRONGLY_ADDED,
]

STATUS_LABELS: dict[ClientStatus, str] = {
    ClientStatus.DOCUMENTS_COLLECTION: "Сбор документов",
    ClientStatus.DOCUMENTS_FORMATION: "Формирование документов",
    ClientStatus.SENT_TO_COURT: "Отправка в суд",
    ClientStatus.VNS: "ВНС",
    ClientStatus.CASE_NUMBER_ASSIGNED: "Присвоен номер",
    ClientStatus.LEFT_WITHOUT_MOTION: "Без движения",
    ClientStatus.APPLICATION_RETURNED: "Заявление возвращено",
    ClientStatus.WAITING_HEARING: "Назначено заседание",
    ClientStatus.HEARING_POSTPONED: "Перенос заседания",
    ClientStatus.LOCAL_SETTLEMENT: "Локальное мировое",
    ClientStatus.PROCEEDINGS_TERMINATED: "Производство прекращено",
    ClientStatus.RESTRUCTURING: "Реструктуризация",
    ClientStatus.CREDITORS_PLANS_APPROVED: "Соб. кред. утверждение планов",
    ClientStatus.PLAN_APPROVED_BY_COURT: "Утв. плана в суде",
    ClientStatus.PLAN_EXECUTION: "Выполнение плана РД",
    ClientStatus.CREDITORS_TO_REALIZATION: "Соб. кред. переход в РИ",
    ClientStatus.REALIZATION: "Реализация",
    ClientStatus.EXCLUDED_FROM_MASS: "Исключение КМ",
    ClientStatus.AUCTION: "Торги",
    ClientStatus.OTHER_AU_WAITING: "Другой АУ · ждём нашего",
    ClientStatus.COMPLETED: "Процедура завершена",
    ClientStatus.OTHER_AU_FINISHED: "Другой АУ · завершено",
    ClientStatus.CLIENT_REFUSED: "Отказ клиента",
    ClientStatus.DUPLICATE: "Дубль",
    ClientStatus.WRONGLY_ADDED: "Ошибочно внесён",
}

# Пояснения показываются в справочнике настроек и в подсказке при смене статуса.
STATUS_DESCRIPTIONS: dict[ClientStatus, str] = {
    ClientStatus.DOCUMENTS_COLLECTION: "Собираем у клиента паспорт, СНИЛС, ИНН, справки о долгах и доходах.",
    ClientStatus.DOCUMENTS_FORMATION: (
        "Юристы готовят заявление и приложения: список кредиторов, опись имущества, выписки."
    ),
    ClientStatus.SENT_TO_COURT: "Пакет подан в арбитраж, ждём регистрации заявления судом.",
    ClientStatus.VNS: "ВНС — пометка по делу, отдельного пояснения нет.",
    ClientStatus.CASE_NUMBER_ASSIGNED: (
        "Суд зарегистрировал заявление, делу присвоен номер А…, заседание ещё не назначено."
    ),
    ClientStatus.LEFT_WITHOUT_MOTION: (
        "Суд оставил заявление без движения: нужно устранить недостатки в срок из определения."
    ),
    ClientStatus.APPLICATION_RETURNED: "Суд вернул заявление. Дело не закрыто: устраняем недоработки и подаём снова.",
    ClientStatus.WAITING_HEARING: "Есть дата заседания; до неё дело идёт без действий.",
    ClientStatus.HEARING_POSTPONED: "Заседание отложено или перенесено: ждём новую дату.",
    ClientStatus.LOCAL_SETTLEMENT: (
        "Мировое соглашение с отдельным кредитором, чаще с банком: долг гасится по договору, дело продолжается."
    ),
    ClientStatus.PROCEEDINGS_TERMINATED: (
        "Суд прекратил производство по делу. Нужна причина. Возобновляется повторной подачей."
    ),
    ClientStatus.RESTRUCTURING: ("Суд ввёл реструктуризацию долгов: процедура идёт, план пока не утверждён."),
    ClientStatus.CREDITORS_PLANS_APPROVED: (
        "Собрание кредиторов утвердило план реструктуризации или погашения долгов."
    ),
    ClientStatus.PLAN_APPROVED_BY_COURT: (
        "Суд утвердил план реструктуризации долгов, дальше клиент платит по графику."
    ),
    ClientStatus.PLAN_EXECUTION: "Клиент исполняет утверждённый план: платежи по графику, отчёты управляющего.",
    ClientStatus.CREDITORS_TO_REALIZATION: (
        "Собрание кредиторов решило перейти от реструктуризации к реализации имущества."
    ),
    ClientStatus.REALIZATION: "Суд ввёл реализацию имущества: процедура идёт, имущество готовят к торгам.",
    ClientStatus.EXCLUDED_FROM_MASS: (
        "Суд исключил имущество из конкурсной массы (единственное жильё, личные вещи), оно не продаётся."
    ),
    ClientStatus.AUCTION: "Имущество выставлено на электронную площадку, идут торги и расчёты с кредиторами.",
    ClientStatus.OTHER_AU_WAITING: (
        "Дело ведёт другой управляющий: подали заявление на смену, ждём назначения нашего АУ. Работа не закрыта."
    ),
    ClientStatus.COMPLETED: "Суд завершил процедуру, клиент освобождён от обязательств.",
    ClientStatus.OTHER_AU_FINISHED: "Управляющим остаётся чужой АУ, смены не будет — мы по делу не работаем.",
    ClientStatus.CLIENT_REFUSED: "Клиент отказался от работы с нами.",
    ClientStatus.DUPLICATE: "Карточка заведена дважды: клиент уже есть в базе.",
    ClientStatus.WRONGLY_ADDED: "Карточка заведена по ошибке: завели не того человека.",
}

STATUS_STAGE: dict[ClientStatus, ClientStage] = {
    ClientStatus.DOCUMENTS_COLLECTION: ClientStage.BEFORE_COURT,
    ClientStatus.DOCUMENTS_FORMATION: ClientStage.BEFORE_COURT,
    ClientStatus.SENT_TO_COURT: ClientStage.BEFORE_COURT,
    ClientStatus.VNS: ClientStage.BEFORE_COURT,
    ClientStatus.CASE_NUMBER_ASSIGNED: ClientStage.COURT,
    ClientStatus.LEFT_WITHOUT_MOTION: ClientStage.COURT,
    ClientStatus.APPLICATION_RETURNED: ClientStage.COURT,
    ClientStatus.WAITING_HEARING: ClientStage.COURT,
    ClientStatus.HEARING_POSTPONED: ClientStage.COURT,
    ClientStatus.LOCAL_SETTLEMENT: ClientStage.COURT,
    ClientStatus.PROCEEDINGS_TERMINATED: ClientStage.COURT,
    ClientStatus.RESTRUCTURING: ClientStage.RESTRUCTURING,
    ClientStatus.CREDITORS_PLANS_APPROVED: ClientStage.RESTRUCTURING,
    ClientStatus.PLAN_APPROVED_BY_COURT: ClientStage.RESTRUCTURING,
    ClientStatus.PLAN_EXECUTION: ClientStage.RESTRUCTURING,
    ClientStatus.CREDITORS_TO_REALIZATION: ClientStage.REALIZATION,
    ClientStatus.REALIZATION: ClientStage.REALIZATION,
    ClientStatus.EXCLUDED_FROM_MASS: ClientStage.REALIZATION,
    ClientStatus.AUCTION: ClientStage.REALIZATION,
    ClientStatus.OTHER_AU_WAITING: ClientStage.COURT,
    ClientStatus.COMPLETED: ClientStage.COMPLETED,
    ClientStatus.OTHER_AU_FINISHED: ClientStage.COMPLETED,
    ClientStatus.CLIENT_REFUSED: ClientStage.COMPLETED,
    ClientStatus.DUPLICATE: ClientStage.COMPLETED,
    ClientStatus.WRONGLY_ADDED: ClientStage.COMPLETED,
}

# Пометки для интерфейса: «action» — нужны документы или решение, статус
# подсвечивается янтарным; «stop» — дело остановлено, но обратимо, красный;
# «final» — дело закрыто. None — обычный статус без подсветки.
STATUS_FLAG: dict[ClientStatus, str | None] = {
    ClientStatus.DOCUMENTS_COLLECTION: None,
    ClientStatus.DOCUMENTS_FORMATION: None,
    ClientStatus.SENT_TO_COURT: None,
    ClientStatus.VNS: None,
    ClientStatus.CASE_NUMBER_ASSIGNED: None,
    ClientStatus.LEFT_WITHOUT_MOTION: "action",
    ClientStatus.APPLICATION_RETURNED: "action",
    ClientStatus.WAITING_HEARING: None,
    ClientStatus.HEARING_POSTPONED: "action",
    ClientStatus.LOCAL_SETTLEMENT: None,
    ClientStatus.PROCEEDINGS_TERMINATED: "stop",
    ClientStatus.RESTRUCTURING: None,
    ClientStatus.CREDITORS_PLANS_APPROVED: None,
    ClientStatus.PLAN_APPROVED_BY_COURT: None,
    ClientStatus.PLAN_EXECUTION: None,
    ClientStatus.CREDITORS_TO_REALIZATION: None,
    ClientStatus.REALIZATION: None,
    ClientStatus.EXCLUDED_FROM_MASS: None,
    ClientStatus.AUCTION: None,
    ClientStatus.OTHER_AU_WAITING: "action",
    ClientStatus.COMPLETED: "final",
    ClientStatus.OTHER_AU_FINISHED: "final",
    ClientStatus.CLIENT_REFUSED: "final",
    ClientStatus.DUPLICATE: "final",
    ClientStatus.WRONGLY_ADDED: "final",
}

STAGE_ORDER: list[ClientStage] = [
    ClientStage.BEFORE_COURT,
    ClientStage.COURT,
    ClientStage.RESTRUCTURING,
    ClientStage.REALIZATION,
    ClientStage.COMPLETED,
]

STAGE_LABELS: dict[ClientStage, str] = {
    ClientStage.BEFORE_COURT: "До суда",
    ClientStage.COURT: "В суде",
    ClientStage.RESTRUCTURING: "Реструктуризация",
    ClientStage.REALIZATION: "Реализация",
    ClientStage.COMPLETED: "Завершено",
}

# Статусы, при которых комментарий обязателен; значение — текст ошибки.
# Пишется в ClientStatusLog.comment, отдельная колонка не нужна.
COMMENT_REQUIRED: dict[ClientStatus, str] = {
    ClientStatus.PROCEEDINGS_TERMINATED: "Укажите причину прекращения",
    ClientStatus.APPLICATION_RETURNED: "Опишите требования суда",
    ClientStatus.LEFT_WITHOUT_MOTION: "Опишите требования суда",
}

# Правила переходов: вперёд свободно, назад при откате или ошибке.
# Реструктуризация зачастую переходит в реализацию — это штатный путь.
STATUS_TRANSITIONS: dict[ClientStatus, list[ClientStatus]] = {
    ClientStatus.DOCUMENTS_COLLECTION: [ClientStatus.DOCUMENTS_FORMATION],
    ClientStatus.DOCUMENTS_FORMATION: [
        ClientStatus.SENT_TO_COURT,
        ClientStatus.DOCUMENTS_COLLECTION,
        ClientStatus.VNS,
    ],
    ClientStatus.SENT_TO_COURT: [
        ClientStatus.CASE_NUMBER_ASSIGNED,
        ClientStatus.APPLICATION_RETURNED,
        ClientStatus.DOCUMENTS_FORMATION,
        ClientStatus.VNS,
    ],
    ClientStatus.VNS: [ClientStatus.SENT_TO_COURT, ClientStatus.DOCUMENTS_FORMATION],
    ClientStatus.CASE_NUMBER_ASSIGNED: [
        ClientStatus.LEFT_WITHOUT_MOTION,
        ClientStatus.APPLICATION_RETURNED,
        ClientStatus.WAITING_HEARING,
        ClientStatus.PROCEEDINGS_TERMINATED,
    ],
    ClientStatus.LEFT_WITHOUT_MOTION: [ClientStatus.CASE_NUMBER_ASSIGNED, ClientStatus.APPLICATION_RETURNED],
    ClientStatus.APPLICATION_RETURNED: [ClientStatus.SENT_TO_COURT, ClientStatus.CASE_NUMBER_ASSIGNED],
    ClientStatus.WAITING_HEARING: [
        ClientStatus.HEARING_POSTPONED,
        ClientStatus.LOCAL_SETTLEMENT,
        ClientStatus.RESTRUCTURING,
        ClientStatus.CREDITORS_PLANS_APPROVED,
        ClientStatus.CREDITORS_TO_REALIZATION,
        ClientStatus.PROCEEDINGS_TERMINATED,
    ],
    ClientStatus.HEARING_POSTPONED: [ClientStatus.WAITING_HEARING, ClientStatus.LOCAL_SETTLEMENT],
    ClientStatus.LOCAL_SETTLEMENT: [
        ClientStatus.WAITING_HEARING,
        ClientStatus.CREDITORS_PLANS_APPROVED,
        ClientStatus.CREDITORS_TO_REALIZATION,
    ],
    ClientStatus.PROCEEDINGS_TERMINATED: [ClientStatus.SENT_TO_COURT],
    ClientStatus.RESTRUCTURING: [
        ClientStatus.CREDITORS_PLANS_APPROVED,
        ClientStatus.PLAN_APPROVED_BY_COURT,
        ClientStatus.PROCEEDINGS_TERMINATED,
    ],
    ClientStatus.CREDITORS_PLANS_APPROVED: [
        ClientStatus.PLAN_APPROVED_BY_COURT,
        ClientStatus.CREDITORS_TO_REALIZATION,
        ClientStatus.PROCEEDINGS_TERMINATED,
    ],
    ClientStatus.PLAN_APPROVED_BY_COURT: [
        ClientStatus.PLAN_EXECUTION,
        ClientStatus.CREDITORS_TO_REALIZATION,
        ClientStatus.PROCEEDINGS_TERMINATED,
    ],
    ClientStatus.PLAN_EXECUTION: [ClientStatus.CREDITORS_TO_REALIZATION, ClientStatus.COMPLETED],
    ClientStatus.CREDITORS_TO_REALIZATION: [
        ClientStatus.REALIZATION,
        ClientStatus.EXCLUDED_FROM_MASS,
        ClientStatus.AUCTION,
        ClientStatus.COMPLETED,
    ],
    ClientStatus.REALIZATION: [
        ClientStatus.EXCLUDED_FROM_MASS,
        ClientStatus.AUCTION,
        ClientStatus.COMPLETED,
    ],
    ClientStatus.EXCLUDED_FROM_MASS: [ClientStatus.AUCTION, ClientStatus.COMPLETED],
    ClientStatus.AUCTION: [
        ClientStatus.COMPLETED,
        ClientStatus.OTHER_AU_WAITING,
        ClientStatus.EXCLUDED_FROM_MASS,
        ClientStatus.CREDITORS_TO_REALIZATION,
    ],
    ClientStatus.OTHER_AU_WAITING: [
        ClientStatus.CASE_NUMBER_ASSIGNED,
        ClientStatus.WAITING_HEARING,
        ClientStatus.RESTRUCTURING,
        ClientStatus.REALIZATION,
        ClientStatus.AUCTION,
        ClientStatus.OTHER_AU_FINISHED,
        ClientStatus.CLIENT_REFUSED,
    ],
    ClientStatus.COMPLETED: [
        ClientStatus.AUCTION,
        ClientStatus.PLAN_EXECUTION,
        ClientStatus.REALIZATION,
    ],
    ClientStatus.OTHER_AU_FINISHED: [ClientStatus.AUCTION, ClientStatus.OTHER_AU_WAITING],
    ClientStatus.CLIENT_REFUSED: [ClientStatus.AUCTION],
    ClientStatus.DUPLICATE: [],
    ClientStatus.WRONGLY_ADDED: [],
}

# Старые коды, которые ещё приходят из Битрикс24, из env и от старых записей.
LEGACY_STATUS_ALIASES: dict[str, ClientStatus] = {
    # Остался только этот код: ``restructuring`` и ``realization`` снова стали
    # статусами 03.12.2026, поэтому алиасы для них больше не нужны.
    "documents_decision": ClientStatus.CASE_NUMBER_ASSIGNED,
}


def normalize_status(value: ClientStatus | str | None) -> ClientStatus | None:
    """Привести код статуса к актуальному. None — код неизвестен."""
    if value is None:
        return None
    if isinstance(value, ClientStatus):
        return value
    code = str(value).strip()
    if not code:
        return None
    code = LEGACY_STATUS_ALIASES.get(code, code)
    try:
        return ClientStatus(code)
    except ValueError:
        return None


def _normalize_stage(value: ClientStage | str | None) -> ClientStage | None:
    if value is None:
        return None
    if isinstance(value, ClientStage):
        return value
    try:
        return ClientStage(str(value).strip())
    except ValueError:
        return None


def stage_of(status: ClientStatus | str | None) -> ClientStage | None:
    """Этап статуса. None — статус неизвестен."""
    normalized = normalize_status(status)
    return STATUS_STAGE.get(normalized) if normalized is not None else None


def statuses_of_stage(stage: ClientStage | str | None) -> list[ClientStatus]:
    """Статусы этапа в порядке таблицы. Пустой список — этап неизвестен."""
    normalized = _normalize_stage(stage)
    if normalized is None:
        return []
    return [status for status in STATUS_ORDER if STATUS_STAGE[status] == normalized]


def is_comment_required(status: ClientStatus | str | None) -> bool:
    """Нужен ли обязательный комментарий при переходе в статус."""
    normalized = normalize_status(status)
    return normalized is not None and normalized in COMMENT_REQUIRED


def comment_requirement_text(status: ClientStatus | str | None) -> str | None:
    """Текст требования к комментарию: что именно нужно указать."""
    normalized = normalize_status(status)
    return COMMENT_REQUIRED.get(normalized) if normalized is not None else None


def status_flag(status: ClientStatus | str | None) -> str | None:
    """Пометка статуса: action, stop, final или None."""
    normalized = normalize_status(status)
    return STATUS_FLAG.get(normalized) if normalized is not None else None


def status_label(status: ClientStatus | str | None) -> str | None:
    """Русская подпись статуса. None — статус неизвестен."""
    normalized = normalize_status(status)
    return STATUS_LABELS.get(normalized) if normalized is not None else None
