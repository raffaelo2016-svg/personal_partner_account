"""Перед выпуском сравниваем итоги каждого кабинета с независимой группировкой БД.
Только чтение. В публичном журнале нет данных партнёров, даже имён и сумм.
"""

import asyncio
import re
from collections import Counter
from datetime import date

from sqlalchemy import text

from app.core.time import moscow_today
from app.database import async_session
from app.services.partner_year import END, REGIONS, START, partner_year, recipient

CONTROL = """
WITH history AS (
    SELECT DISTINCT client_id FROM client_status_logs
    WHERE to_status = 'completed' AND from_status <> 'completed'
        AND EXTRACT(YEAR FROM changed_at + interval '3 hours') = 2026
), cards AS (
    SELECT id, partner_id, region, court_procedure_date, (created_at + interval '3 hours')::date AS received
    FROM clients WHERE deleted_at IS NULL AND status NOT IN ('duplicate','wrongly_added')
)
SELECT p.user_id, p.director_name, p.company_name, p.short_name, p.full_legal_name, p.partner_type,
    count(c.id) AS total,
    count(c.id) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS transfers,
    count(c.id) FILTER (WHERE c.court_procedure_date BETWEEN DATE '2026-01-01' AND :cutoff) AS started,
    array_agg(c.region) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS regions,
    array_agg(c.received) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS dates,
    count(h.client_id) AS finished, min(c.received) AS first_day
FROM partners p LEFT JOIN cards c ON c.partner_id = p.id LEFT JOIN history h ON h.client_id = c.id
WHERE p.deleted_at IS NULL AND p.status = 'active'
    AND p.created_at < TIMESTAMP '2026-12-31 21:00:00'
GROUP BY p.id
"""


def company_key(value: str) -> str:
    normalized = " ".join(value.casefold().split()).replace("общество с ограниченной ответственностью", "ооо")
    return re.sub(r"[^а-яёa-z0-9]", "", normalized)


async def main(today: date | None = None):
    today = today or moscow_today()
    if not START <= today < END:
        return
    async with async_session() as db:
        await db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        rows = (await db.execute(text(CONTROL), {"cutoff": min(today, date(2026, 12, 31))})).all()
        unknown = False
        for row in rows:
            actual = await partner_year(db, row.user_id, today)
            counts = Counter(d.month for d in row.dates or [])
            leaders = [m for m in counts if counts[m] == max(counts.values())]
            peak = leaders[0] if len(counts) > 1 and len(leaders) == 1 else None
            regions = {(r or "").strip().casefold() for r in row.regions or []}
            name, company = recipient(
                row.partner_type, row.company_name, row.director_name, row.short_name, row.full_legal_name
            )
            # Сверяем с исходными полями того же пользователя независимо от выбора адресата.
            if name and name.casefold() not in (row.director_name + " " + row.company_name).casefold().split():
                raise RuntimeError("Greeting name not found in profile")
            if company and (
                name
                or company_key(company)
                not in {company_key(v) for v in (row.company_name, row.short_name, row.full_legal_name) if v}
            ):
                raise RuntimeError("Greeting company not found in profile")
            if not (name or company):
                unknown |= row.company_name.strip().casefold() not in {
                    "",
                    "—",
                    "-",
                    "без партнера",
                    "без партнёра",
                    "курск",
                    "челябинск",
                }
            expected = {
                "regions": len(regions) if regions <= REGIONS else None,
                "peak_month": peak,
                "peak_count": counts[peak] if peak else None,
                "user_id": str(row.user_id),
                "name": name,
                "company": company,
                "has_history": row.total > 0,
                "transfers": row.transfers,
                "started": row.started,
                "finished": row.finished,
                "first_month": row.first_day.month if row.first_day and row.first_day.year == 2026 else None,
            }
            if not actual or any(actual[k] != v for k, v in expected.items()):
                raise RuntimeError("Partner recap reconciliation failed")
        if not rows:
            raise RuntimeError("No eligible partner profiles for reconciliation")
        if unknown:
            print("Partner greetings: additional neutral salutations, review profiles")
        else:
            print("Partner greetings: all recipients verified except empty or service labels")
        print("Partner recap: matched all eligible profiles")


if __name__ == "__main__":
    asyncio.run(main())
