"""Персональные итоги. Период совпадает с фильтром дашборда по Москве."""

import re
from collections import Counter
from datetime import date
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.time import moscow_date_start_utc, moscow_today
from app.models.client import Client
from app.models.client_status_log import ClientStatusLog
from app.models.enums import ClientStatus
from app.models.partner import Partner
from app.validation.regions import REGION_NAMES

START = date(2026, 12, 30)
NEW_YEAR = date(2027, 1, 1)
END = date(2027, 2, 1)
YEAR_START = date(2026, 1, 1)
REGIONS = {name.casefold() for name in REGION_NAMES}


# Короткие записи в поле ФИО могут быть названием фирмы, именем с городом,
# "имя фамилия" или "фамилия имя". Выбираем только однозначное имя.
COMMON_NAMES = frozenset(
    [
        "авдей",
        "агата",
        "адам",
        "аида",
        "александр",
        "александра",
        "алексей",
        "алина",
        "алик",
        "алиса",
        "алла",
        "алёна",
        "алена",
        "анастасия",
        "анатолий",
        "андрей",
        "анна",
        "антон",
        "антонина",
        "анфиса",
        "артем",
        "артём",
        "артур",
        "богдан",
        "борис",
        "вадим",
        "валентина",
        "валерий",
        "валерия",
        "василий",
        "вера",
        "виктор",
        "виктория",
        "виталий",
        "владимир",
        "владислав",
        "галина",
        "геннадий",
        "георгий",
        "глеб",
        "дарья",
        "денис",
        "диана",
        "дмитрий",
        "евгений",
        "евгения",
        "екатерина",
        "елена",
        "елизавета",
        "иван",
        "игорь",
        "илья",
        "инна",
        "ирина",
        "кирилл",
        "константин",
        "ксения",
        "лев",
        "леонид",
        "любовь",
        "людмила",
        "максим",
        "марина",
        "мария",
        "михаил",
        "надежда",
        "наталия",
        "наталья",
        "никита",
        "николай",
        "оксана",
        "олег",
        "ольга",
        "павел",
        "петр",
        "пётр",
        "роман",
        "руслан",
        "светлана",
        "семён",
        "сергей",
        "софия",
        "станислав",
        "татьяна",
        "юлия",
        "юрий",
        "яна",
        "ярослав",
    ]
)


def greeting_name(value: str) -> str | None:
    parts = value.casefold().split()
    if not parts or not all(re.fullmatch(r"[а-яё]{2,30}(-[а-яё]{2,30})?", p) for p in parts):
        return None
    if set(parts) & {"ооо", "ип", "ао", "директор", "юрист", "компания", "партнер", "партнёр", "тест", "нет"}:
        return None
    if len(parts) <= 2:
        names = COMMON_NAMES.intersection(parts)
        return next(iter(names)).title() if len(names) == 1 else None
    if len(parts) == 3 and parts[2].endswith(("ич", "вна", "ична", "оглы", "кызы")):
        return parts[1].title()
    return None


LEGAL_FORM = re.compile(r'^(ООО|ПАО|ОАО|ЗАО|АО|АНО|СРО|НКО|ФГУП|МУП)(?=\s|["«“„]|$)', re.I)
SOLE_TRADER = re.compile(r"^(?:ип|индивидуальный предприниматель)\s+", re.I)
# В старых карточках встречаются как названия организаций в поле ФИО,
# так и служебные записи с городом вместо адресата.
NO_ADDRESSEE = REGIONS | {
    "без партнера",
    "без партнёра",
    "не указан",
    "нет",
    "тест",
    "компания",
    "директор",
    "не указано",
    "частное лицо",
    "физическое лицо",
    "юрист",
    "партнер",
    "партнёр",
    "курск",
    "челябинск",
}


def company_label(value: str) -> str | None:
    value = re.sub(r"^общество с ограниченной ответственностью\b", "ООО", value, flags=re.I)
    match = LEGAL_FORM.match(value)
    prefix = match[1].upper() if match else ""
    body = value[len(prefix) :].strip()
    body = body.translate(str.maketrans("«»„“”", '"' * 5))
    body = body.strip('" ').replace('"', "").strip() if body.startswith('"') else re.sub(r'"([^"]+)"', r"«\1»", body)
    if (
        not re.search(r"[а-яёa-z]", body, re.I)
        or body.casefold() in NO_ADDRESSEE
        or re.search(r"@|://|\d{7}|[<>]", body)
        or len(body) > 90
    ):
        return None
    if prefix:
        return f"{prefix} {body}" if "«" in body else f"{prefix} «{body}»"
    return body if "«" in body else f"«{body}»"


def recipient(
    partner_type: str, company_name: str, director_name: str, short_name: str | None, full_legal_name: str | None
) -> tuple[str | None, str | None]:
    """Возвращаем только один адресат из реквизитов текущего кабинета."""
    director = " ".join(director_name.split())
    company = " ".join(company_name.split())
    name = greeting_name(SOLE_TRADER.sub("", director))
    if partner_type == "entrepreneur" or SOLE_TRADER.match(company):
        return name or greeting_name(SOLE_TRADER.sub("", company)), None

    for raw in (company, short_name, full_legal_name):
        value = " ".join((raw or "").split())
        if not value or value.casefold() in NO_ADDRESSEE or SOLE_TRADER.match(value):
            continue
        corporate = LEGAL_FORM.match(value) or value.casefold().startswith("общество с ограниченной ответственностью ")
        if not corporate:
            if greeting_name(value) or re.search(r"\b[А-ЯЁ]\.", value):
                continue
            # При импорте под типом individual сохранены и бренды.
            legacy_brand = value == director and (
                re.fullmatch(r"[А-ЯЁA-Z]{2,8}", value)
                or re.search(r"\b(?:бюро|юрист|служба|центр|группа|агентство)\b|^юр\w+", value, re.I)
                or (
                    re.fullmatch(r"[А-ЯЁ][а-яё]{4,}", value)
                    and not re.search(r"(ов|ев|ин|ова|ева|ина|ский|ская|енко|ян|дзе|ич)$", value)
                )
            )
            if partner_type not in ("legal", "company") and not legacy_brand:
                continue
        if label := company_label(value):
            return None, label
    return name or greeting_name(company), None


async def partner_year(db: AsyncSession, user_id: UUID, today: date) -> dict | None:
    if not START <= today < END:
        return None
    partner = (
        await db.execute(
            select(
                Partner.id,
                Partner.director_name,
                Partner.created_at,
                Partner.partner_type,
                Partner.company_name,
                Partner.short_name,
                Partner.full_legal_name,
            ).where(Partner.user_id == user_id, Partner.deleted_at.is_(None), Partner.status == "active")
        )
    ).one_or_none()
    if partner is None or moscow_today(partner.created_at) >= NEW_YEAR:
        return None

    completed = exists().where(
        ClientStatusLog.client_id == Client.id,
        ClientStatusLog.to_status == ClientStatus.COMPLETED,
        ClientStatusLog.from_status != ClientStatus.COMPLETED,
        ClientStatusLog.changed_at >= moscow_date_start_utc(YEAR_START),
        ClientStatusLog.changed_at < moscow_date_start_utc(NEW_YEAR),
    )
    clients = (
        await db.execute(
            select(Client.created_at, Client.region, Client.court_procedure_date, completed.label("finished")).where(
                Client.partner_id == partner.id,
                Client.deleted_at.is_(None),
                Client.status.not_in([ClientStatus.DUPLICATE, ClientStatus.WRONGLY_ADDED]),
            )
        )
    ).all()
    dates = [moscow_today(c.created_at) for c in clients]
    first = min(dates, default=None)
    months = Counter(d.month for d in dates if d.year == 2026)
    regions = {(c.region or "").strip().casefold() for c, d in zip(clients, dates, strict=True) if d.year == 2026}
    most = months.most_common(2)
    peak = most[0][0] if len(most) == 2 and most[0][1] > most[1][1] else None
    # Не приглашаем к первому делу партнёра, уже передавшего клиента в январе.
    started = sum(
        bool(c.court_procedure_date and YEAR_START <= c.court_procedure_date <= min(today, date(2026, 12, 31)))
        for c in clients
    )
    name, company = recipient(
        partner.partner_type, partner.company_name, partner.director_name, partner.short_name, partner.full_legal_name
    )
    return {
        "user_id": str(user_id),
        "name": name,
        "company": company,
        "today": today,
        "has_history": bool(clients),
        "transfers": months.total(),
        "regions": len(regions) if regions <= REGIONS else None,
        "first_month": first.month if first and first.year == 2026 else None,
        "peak_month": peak,
        "peak_count": months[peak] if peak else None,
        "started": started,
        "finished": sum(c.finished for c in clients),
    }
