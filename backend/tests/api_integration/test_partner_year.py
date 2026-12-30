from datetime import date, datetime
from unittest.mock import patch

from sqlalchemy import update

from app.models.client import Client
from app.models.client_status_log import ClientStatusLog
from app.models.partner import Partner
from app.services import check_partner_year
from app.services.partner_year import greeting_name, partner_year, recipient
from tests.api_integration.conftest import auth
from tests.conftest import async_session_test


async def test_personal_results(client, db_session, partner, partner2, partner_token, partner_token2, admin_token):
    for p, name in [(partner, "Иванов Николай Андреевич"), (partner2, "Соколова Анна")]:
        await db_session.execute(
            update(Partner).where(Partner.id == p.id).values(director_name=name, created_at=datetime(2025, 1, 1))
        )

    def card(when, **kw):
        return Client(partner_id=partner.id, type="before_court", full_name="Test", created_at=when, **kw)

    old = card(datetime(2025, 12, 31, 20, 59))
    day = datetime(2026, 12, 29)
    db_session.add_all(
        [
            old,
            card(datetime(2025, 12, 31, 21), region="Москва"),
            card(day, region="Воронежская область", court_procedure_date=date(2026, 12, 29)),
            card(day, region="Москва"),
            card(day, status="duplicate"),
            card(day, status="wrongly_added"),
            card(day, deleted_at=day),
            card(datetime(2026, 12, 31, 21)),
        ]
    )
    await db_session.flush()
    for i in range(2):
        db_session.add(
            ClientStatusLog(
                id=8000 + i,
                client_id=old.id,
                from_status="realization",
                to_status="completed",
                changed_at=day,
                changed_by=partner.user_id,
            )
        )
    await db_session.commit()
    path = "/api/v1/dashboard/year-2026"
    with patch("app.api.dashboard.moscow_today", return_value=date(2027, 1, 1)):
        response = await client.get(path, headers=auth(partner_token))
        assert response.status_code == 200
        assert "no-store" in response.headers["cache-control"]
        assert response.json() == {
            "user_id": str(partner.user_id),
            "today": "2027-01-01",
            "name": "Николай",
            "company": None,
            "has_history": True,
            "transfers": 3,
            "regions": 2,
            "started": 1,
            "finished": 1,
            "peak_month": 12,
            "peak_count": 2,
            "first_month": None,
        }
        empty = (await client.get(path, params={"partner_id": str(partner.id)}, headers=auth(partner_token2))).json()
        assert empty["name"] == "Анна" and not empty["has_history"]
        assert empty["transfers"] == empty["started"] == empty["finished"] == 0
        await db_session.execute(
            update(Partner).where(Partner.id == partner2.id).values(company_name='ООО "ЮРИТЕХ"', partner_type="legal")
        )
        await db_session.commit()
        org = (await client.get(path, headers=auth(partner_token2))).json()
        assert org["name"] is None and org["company"] == "ООО «ЮРИТЕХ»"
        assert org["transfers"] == 0
        assert (await client.get(path, headers=auth(partner_token))).json() == response.json()
        assert (await client.get(path, headers=auth(admin_token))).status_code == 403
        assert (await client.get(path)).status_code in (401, 403)
    if db_session.get_bind().dialect.name == "postgresql":
        with patch.object(check_partner_year, "async_session", async_session_test):
            await check_partner_year.main(date(2027, 1, 1))
    assert await partner_year(db_session, partner.user_id, date(2026, 12, 29)) is None
    assert await partner_year(db_session, partner.user_id, date(2027, 2, 1)) is None
    assert greeting_name("ООО Право") is None
    assert greeting_name("Иванов И. И.") is None


def test_partner_greeting():
    for original in ('ООО "ЮРИТЕХ"', "ООО «ЮРИТЕХ»", "ООО ЮРИТЕХ", 'Общество с ограниченной ответственностью "ЮРИТЕХ"'):
        assert recipient("individual", original, original, None, None) == (None, "ООО «ЮРИТЕХ»")
        assert recipient("legal", original, "Иванов Иван Иванович", None, None) == (None, "ООО «ЮРИТЕХ»")
    assert recipient("legal", "—", "", "АО Маяк", None) == (None, "АО «Маяк»")
    assert recipient("company", "—", "", None, 'ООО "Маяк"') == (None, "ООО «Маяк»")
    assert recipient("entrepreneur", "ИП Иванов Максим", "—", None, None) == ("Максим", None)
    assert recipient("individual", "Бюро права", "Бюро права", None, None) == (None, "«Бюро права»")
    assert recipient("individual", "Соколова Анна", "Соколова Анна", None, None) == ("Анна", None)
    for value in ("Курск", "Без партнера", "Челябинск", "—", "Иванов И. И.", "test@example.org", "123456789"):
        assert recipient("individual", value, value, None, None) == (None, None)
