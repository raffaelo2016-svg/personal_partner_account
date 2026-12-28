"""Полные API-тесты: Финансы — court-fees, summary, debt-banner, pay, history."""

from datetime import timedelta

from httpx import AsyncClient

from app.core.time import moscow_today
from app.services import finance_service
from app.services.promotion_service import add_calendar_month
from tests.api_integration.conftest import auth, create_client
from tests.conftest import async_session_test


class TestCourtFees:
    async def test_list_empty(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))
        assert resp.status_code == 200
        assert "items" in resp.json()

    async def test_list_after_client_creation(self, client: AsyncClient, partner_token):
        """Создание клиента автоматически создаёт court_fee."""
        await create_client(client, partner_token)
        data = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()
        assert data["total"] >= 1

    async def test_list_pagination(self, client: AsyncClient, partner_token):
        for _ in range(3):
            await create_client(client, partner_token)
        data = (
            await client.get("/api/v1/finance/court-fees", params={"page_size": 2}, headers=auth(partner_token))
        ).json()
        assert len(data["items"]) <= 2
        assert data["total"] >= 3

    async def test_filter_by_status(self, client: AsyncClient, partner_token):
        await create_client(client, partner_token)
        resp = await client.get("/api/v1/finance/court-fees", params={"status": "unpaid"}, headers=auth(partner_token))
        assert resp.status_code == 200


class TestCourtFeeSummary:
    async def test_structure(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))
        assert resp.status_code == 200
        data = resp.json()
        for key in ("total_debt", "current_debt", "overdue_debt", "unpaid_count"):
            assert key in data

    async def test_with_fee(self, client: AsyncClient, partner_token):
        await create_client(client, partner_token)
        data = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert data["unpaid_count"] >= 1

    async def test_free_client_limit_is_used_before_paid_fees(
        self,
        client: AsyncClient,
        partner_token,
        partner,
    ):
        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            saved_partner.free_client_limit = 2
            await session.commit()

        for index in range(3):
            await create_client(client, partner_token, full_name=f"Льготный клиент {index}")

        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        promo_fees = [fee for fee in fees if fee["status"] == "promo_free"]
        paid_fees = [fee for fee in fees if fee["status"] == "unpaid"]

        assert len(promo_fees) == 2
        assert all(fee["amount"] == 0 for fee in promo_fees)
        assert all(fee["discount_amount"] == fee["base_amount"] for fee in promo_fees)
        assert len(paid_fees) == 1

        summary = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert summary["free_client_limit"] == 2
        assert summary["free_clients_used"] == 2
        assert summary["free_clients_remaining"] == 0
        assert summary["promotion_active"] is False
        assert summary["promotion_start_date"] == moscow_today().isoformat()
        assert summary["promotion_end_date"] == add_calendar_month(moscow_today()).isoformat()

    async def test_promotion_starts_on_first_client_not_admin_date(
        self,
        client: AsyncClient,
        partner_token,
        partner,
    ):
        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            saved_partner.free_client_limit = 10
            # These are dates from the old admin-selected-period model and
            # must not affect the new period.
            saved_partner.promotion_start_date = moscow_today() - timedelta(days=60)
            saved_partner.promotion_end_date = moscow_today() - timedelta(days=30)
            await session.commit()

        await create_client(client, partner_token, full_name="Первый клиент")
        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]

        assert fees[0]["status"] == "promo_free"
        assert fees[0]["amount"] == 0

        summary = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert summary["promotion_start_date"] == moscow_today().isoformat()
        assert summary["promotion_end_date"] == add_calendar_month(moscow_today()).isoformat()
        assert summary["promotion_active"] is True

        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            assert saved_partner.promotion_start_date == moscow_today()
            assert saved_partner.promotion_end_date == add_calendar_month(moscow_today())

    async def test_promotion_month_ends_even_when_limit_is_not_used(
        self,
        client: AsyncClient,
        partner_token,
        partner,
        monkeypatch,
    ):
        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            saved_partner.free_client_limit = 10
            await session.commit()

        await create_client(client, partner_token, full_name="Первый клиент")
        start = moscow_today()
        end = add_calendar_month(start)

        monkeypatch.setattr(finance_service, "moscow_today", lambda: end)
        await create_client(client, partner_token, full_name="Клиент в последний день")

        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        by_name = {fee["client_name"]: fee for fee in fees}
        assert by_name["Клиент в последний день"]["status"] == "promo_free"

        monkeypatch.setattr(finance_service, "moscow_today", lambda: end + timedelta(days=1))
        await create_client(client, partner_token, full_name="Клиент после месяца")

        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        by_name = {fee["client_name"]: fee for fee in fees}
        assert by_name["Клиент после месяца"]["status"] == "unpaid"
        assert by_name["Клиент после месяца"]["amount"] == by_name["Клиент после месяца"]["base_amount"]

        summary = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert summary["free_clients_used"] == 2
        assert summary["free_clients_remaining"] == 0
        assert summary["promotion_active"] is False
        assert summary["promotion_end_date"] == end.isoformat()

    async def test_admin_extension_keeps_promotion_active_until_new_end_date(
        self,
        client: AsyncClient,
        partner_token,
        partner,
        admin_token,
        monkeypatch,
    ):
        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            saved_partner.free_client_limit = 10
            await session.commit()

        await create_client(client, partner_token, full_name="Первый клиент")
        base_end = add_calendar_month(moscow_today())
        extended_end = base_end + timedelta(days=31)

        resp = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": extended_end.isoformat()},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["promotion_extended_until"] == extended_end.isoformat()
        assert data["promotion_end_date"] == extended_end.isoformat()

        # Клиент после автоматического месяца, но до даты продления, — бесплатный.
        monkeypatch.setattr(finance_service, "moscow_today", lambda: base_end + timedelta(days=10))
        await create_client(client, partner_token, full_name="Клиент в продлённый период")

        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        by_name = {fee["client_name"]: fee for fee in fees}
        assert by_name["Клиент в продлённый период"]["status"] == "promo_free"

        summary = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert summary["promotion_active"] is True
        assert summary["promotion_end_date"] == extended_end.isoformat()
        assert summary["free_clients_remaining"] == 8

        # После даты продления льгота заканчивается.
        monkeypatch.setattr(finance_service, "moscow_today", lambda: extended_end + timedelta(days=1))
        await create_client(client, partner_token, full_name="Клиент после продления")

        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        by_name = {fee["client_name"]: fee for fee in fees}
        assert by_name["Клиент после продления"]["status"] == "unpaid"
        summary = (await client.get("/api/v1/finance/court-fees/summary", headers=auth(partner_token))).json()
        assert summary["promotion_active"] is False
        assert summary["promotion_end_date"] == extended_end.isoformat()

    async def test_admin_extension_validates_base_period_and_can_be_cleared(
        self,
        client: AsyncClient,
        partner_token,
        partner,
        admin_token,
        monkeypatch,
    ):
        async with async_session_test() as session:
            saved_partner = await session.get(type(partner), partner.id)
            saved_partner.free_client_limit = 10
            await session.commit()

        await create_client(client, partner_token, full_name="Первый клиент")
        base_end = add_calendar_month(moscow_today())
        extended_end = base_end + timedelta(days=30)

        too_early = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": base_end.isoformat()},
            headers=auth(admin_token),
        )
        assert too_early.status_code == 400
        assert "позже" in too_early.json()["detail"]

        accepted = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": extended_end.isoformat()},
            headers=auth(admin_token),
        )
        assert accepted.status_code == 200
        assert accepted.json()["promotion_extended_until"] == extended_end.isoformat()

        # После окончания продления можно сохранять карточку с прежней датой,
        # но назначить уже прошедшую новую дату нельзя.
        from app.services import partner_service

        monkeypatch.setattr(partner_service, "moscow_today", lambda: extended_end + timedelta(days=10))
        past_new = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": (extended_end + timedelta(days=5)).isoformat()},
            headers=auth(admin_token),
        )
        assert past_new.status_code == 400
        assert "прошла" in past_new.json()["detail"]

        saved = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": extended_end.isoformat()},
            headers=auth(admin_token),
        )
        assert saved.status_code == 200
        assert saved.json()["promotion_extended_until"] == extended_end.isoformat()

        cleared = await client.put(
            f"/api/v1/admin/partners/{partner.id}",
            json={"promotion_extended_until": None},
            headers=auth(admin_token),
        )
        assert cleared.status_code == 200
        assert cleared.json()["promotion_extended_until"] is None
        assert cleared.json()["promotion_end_date"] == base_end.isoformat()


class TestDebtBanner:
    async def test_structure(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/finance/debt-banner", headers=auth(partner_token))
        assert resp.status_code == 200
        data = resp.json()
        assert "total_debt" in data
        assert "has_debt" in data


class TestPayment:
    async def test_pay_nonexistent(self, client: AsyncClient, partner_token):
        resp = await client.post(
            "/api/v1/finance/pay",
            json={
                "court_fee_id": "00000000-0000-0000-0000-000000000000",
                "payment_method": "card",
            },
            headers=auth(partner_token),
        )
        assert resp.status_code in (400, 404)

    async def test_pay_existing(self, client: AsyncClient, partner_token):
        await create_client(client, partner_token)
        fees = (await client.get("/api/v1/finance/court-fees", headers=auth(partner_token))).json()["items"]
        if fees:
            resp = await client.post(
                "/api/v1/finance/pay",
                json={
                    "court_fee_id": fees[0]["id"],
                    "payment_method": "card",
                },
                headers=auth(partner_token),
            )
            assert resp.status_code in (200, 201)


class TestTransactionHistory:
    async def test_empty(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/finance/history", headers=auth(partner_token))
        assert resp.status_code == 200
        assert "items" in resp.json()

    async def test_unauthenticated(self, client: AsyncClient):
        resp = await client.get("/api/v1/finance/history")
        assert resp.status_code in (401, 403)
