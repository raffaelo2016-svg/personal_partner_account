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


async def partner_year(db: AsyncSession, user_id: UUID, today: date) -> dict | None:
    if not START <= today < END:
        return None
    partner = (
        await db.execute(
            select(Partner.id, Partner.director_name, Partner.created_at).where(
                Partner.user_id == user_id, Partner.deleted_at.is_(None), Partner.status == "active"
            )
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
    return {
        "user_id": str(user_id),
        "name": greeting_name(partner.director_name),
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
