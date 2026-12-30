"""Перед выпуском сравниваем итоги каждого кабинета с независимой группировкой БД.
Только чтение. В публичном журнале нет данных партнёров, даже имён и сумм.
"""

import asyncio
from collections import Counter
from datetime import date

from sqlalchemy import text

from app.core.time import moscow_today
from app.database import async_session
from app.services.partner_year import END, REGIONS, START, greeting_name, partner_year

CONTROL = """
WITH history AS (
    SELECT DISTINCT client_id FROM client_status_logs
    WHERE to_status = 'completed' AND from_status <> 'completed'
        AND EXTRACT(YEAR FROM changed_at + interval '3 hours') = 2026
), cards AS (
    SELECT id, partner_id, region, court_procedure_date, (created_at + interval '3 hours')::date AS received
    FROM clients WHERE deleted_at IS NULL AND status NOT IN ('duplicate','wrongly_added')
)
SELECT p.user_id, p.director_name, count(c.id) AS total,
    count(c.id) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS transfers,
    count(c.id) FILTER (WHERE c.court_procedure_date BETWEEN DATE '2026-01-01' AND :cutoff) AS started,
    array_agg(c.region) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS regions,
    array_agg(c.received) FILTER (WHERE EXTRACT(YEAR FROM c.received) = 2026) AS dates,
    count(h.client_id) AS finished, min(c.received) AS first_day
FROM partners p LEFT JOIN cards c ON c.partner_id = p.id LEFT JOIN history h ON h.client_id = c.id
WHERE p.deleted_at IS NULL AND p.status = 'active'
    AND p.created_at < TIMESTAMP '2026-12-31 21:00:00'
GROUP BY p.user_id, p.director_name
"""


async def main(today: date | None = None):
    today = today or moscow_today()
    if not START <= today < END:
        return
    async with async_session() as db:
        await db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        rows = (await db.execute(text(CONTROL), {"cutoff": min(today, date(2026, 12, 31))})).all()
        for row in rows:
            actual = await partner_year(db, row.user_id, today)
            counts = Counter(d.month for d in row.dates or [])
            leaders = [m for m in counts if counts[m] == max(counts.values())]
            peak = leaders[0] if len(counts) > 1 and len(leaders) == 1 else None
            regions = {(r or "").strip().casefold() for r in row.regions or []}
            expected = {
                "regions": len(regions) if regions <= REGIONS else None,
                "peak_month": peak,
                "peak_count": counts[peak] if peak else None,
                "user_id": str(row.user_id),
                "name": greeting_name(row.director_name),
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
        print("Partner recap: matched all eligible profiles")


if __name__ == "__main__":
    asyncio.run(main())
