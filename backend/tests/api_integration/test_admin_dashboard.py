"""Admin dashboard: структура ответа, доступ, фильтры периода."""

from datetime import date, datetime, time, timedelta

from httpx import AsyncClient

from app.core.time import moscow_today
from app.models.client import Client
from app.models.transaction import Transaction
from tests.api_integration.conftest import auth
from tests.conftest import async_session_test


class TestAdminDashboard:
    async def test_dashboard_structure(self, client: AsyncClient, admin_token, partner_token):
        resp = await client.get("/api/v1/admin/dashboard", headers=auth(admin_token))
        assert resp.status_code == 200
        data = resp.json()
        assert "main_stats" in data
        assert "movement_stats" in data
        assert "finance_stats" in data
        assert "comparison_stats" in data
        assert "risk_stats" in data
        assert "activity_trend" in data
        assert "top_partners" in data

    async def test_main_stats_fields(self, client: AsyncClient, admin_token, partner_token):
        resp = await client.get("/api/v1/admin/dashboard", headers=auth(admin_token))
        stats = resp.json()["main_stats"]
        for key in (
            "partners_count",
            "total_partners",
            "transmitting_partners",
            "activation_rate",
            "clients_per_active_partner",
        ):
            assert key in stats

    async def test_analytics_sections_have_expected_fields(self, client: AsyncClient, admin_token):
        data = (await client.get("/api/v1/admin/dashboard", headers=auth(admin_token))).json()
        assert len(data["activity_trend"]) == 6
        assert "collection_rate" in data["finance_stats"]
        assert "without_movement" in data["movement_stats"]
        assert "partners_without_first_client" in data["risk_stats"]

    async def test_partner_forbidden(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/admin/dashboard", headers=auth(partner_token))
        assert resp.status_code == 403

    async def test_unauthenticated(self, client: AsyncClient):
        resp = await client.get("/api/v1/admin/dashboard")
        assert resp.status_code in (401, 403)


class TestAdminDashboardPeriod:
    async def _add_txn(self, partner_id, created_at: datetime, amount: int = 10000) -> None:
        async with async_session_test() as session:
            txn = Transaction(
                partner_id=partner_id,
                amount=amount,
                status="completed",
                payment_method="yoo_money",
                created_at=created_at,
            )
            session.add(txn)
            await session.commit()

    async def test_range_filters_transactions(self, client: AsyncClient, admin_token, partner):
        today = date.today()
        old = datetime.combine(today - timedelta(days=10), datetime.min.time())
        recent = datetime.combine(today, datetime.min.time())
        await self._add_txn(partner.id, old)
        await self._add_txn(partner.id, recent)

        # today-only — только свежая транзакция
        resp = await client.get(
            f"/api/v1/admin/dashboard?date_from={today}&date_to={today}",
            headers=auth(admin_token),
        )
        data = resp.json()
        assert len(data["recent_transactions"]) == 1

        # широкий диапазон — обе
        resp_wide = await client.get(
            f"/api/v1/admin/dashboard?date_from={today - timedelta(days=30)}&date_to={today}",
            headers=auth(admin_token),
        )
        assert len(resp_wide.json()["recent_transactions"]) == 2

    async def test_partners_count_filtered_by_period(self, client: AsyncClient, admin_token, partner, partner2):
        # partner/partner2 только что созданы — сегодня. Диапазон из прошлого
        # даёт ноль партнёров.
        past = date.today() - timedelta(days=30)
        resp = await client.get(
            f"/api/v1/admin/dashboard?date_from={past - timedelta(days=1)}&date_to={past}",
            headers=auth(admin_token),
        )
        stats = resp.json()["main_stats"]
        assert stats["partners_count"] == 0
        assert stats["total_clients"] == 0

    async def test_top_partners_include_only_in_period(self, client: AsyncClient, admin_token, partner):
        past = date.today() - timedelta(days=30)
        resp = await client.get(
            f"/api/v1/admin/dashboard?date_from={past - timedelta(days=1)}&date_to={past}",
            headers=auth(admin_token),
        )
        # партнёр создан сегодня → не попадает в топ за прошлый период
        assert resp.json()["top_partners"] == []


class TestAdminDashboardMoscowBoundaries:
    """Периоды считаются по московским календарным суткам, а не по UTC."""

    async def _add_client(self, partner_id, created_at: datetime) -> None:
        async with async_session_test() as session:
            client = Client(
                partner_id=partner_id,
                type="before_court",
                document_preparation_mode="uritech",
                document_generation_data={},
                status="documents_collection",
                full_name="Клиент на границе суток",
                created_at=created_at,
            )
            session.add(client)
            await session.commit()

    async def test_today_includes_early_moscow_morning(self, client: AsyncClient, admin_token, partner):
        today = moscow_today()
        # 01:00 МСК — это 22:00 UTC предыдущих суток.
        early_msk_today = datetime.combine(today, time(1, 0)) - timedelta(hours=3)
        await self._add_client(partner.id, early_msk_today)

        resp_today = await client.get(
            f"/api/v1/admin/dashboard?date_from={today}&date_to={today}",
            headers=auth(admin_token),
        )
        assert resp_today.json()["main_stats"]["total_clients"] == 1

        yesterday = today - timedelta(days=1)
        resp_yesterday = await client.get(
            f"/api/v1/admin/dashboard?date_from={yesterday}&date_to={yesterday}",
            headers=auth(admin_token),
        )
        assert resp_yesterday.json()["main_stats"]["total_clients"] == 0

    async def test_month_includes_first_day_after_midnight_moscow(self, client: AsyncClient, admin_token, partner):
        today = moscow_today()
        first_day = today.replace(day=1)
        # 01:00 МСК 1-го числа — это 22:00 UTC последнего дня прошлого месяца.
        early_msk_first_day = datetime.combine(first_day, time(1, 0)) - timedelta(hours=3)
        await self._add_client(partner.id, early_msk_first_day)

        resp = await client.get(
            f"/api/v1/admin/dashboard?date_from={first_day}&date_to={today}",
            headers=auth(admin_token),
        )
        assert resp.json()["main_stats"]["total_clients"] == 1

        previous_month_end = first_day - timedelta(days=1)
        resp_prev = await client.get(
            f"/api/v1/admin/dashboard?date_from={previous_month_end - timedelta(days=1)}&date_to={previous_month_end}",
            headers=auth(admin_token),
        )
        assert resp_prev.json()["main_stats"]["total_clients"] == 0
