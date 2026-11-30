"""Персональный администратор партнёра: назначение, перезакрепление, снятие.

Доступ — только super_admin. Партнёр видит своего администратора через
``GET /profile/manager``, карточка партнёра — через ``manager_id`` /
``manager_name``.
"""

from httpx import AsyncClient

from tests.api_integration.conftest import _create_partner, _create_user, auth, create_client


class TestAdminPartnerAssignment:
    async def test_empty_list(self, client: AsyncClient, super_admin_token, admin_user):
        resp = await client.get(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["admin"]["id"] == str(admin_user.id)
        assert data["admin"]["email"] == "integ_admin@test.com"
        assert data["partners"] == []

    async def test_assign_partner(self, client: AsyncClient, super_admin_token, admin_user, partner):
        resp = await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 200
        partners = resp.json()["partners"]
        assert [p["id"] for p in partners] == [str(partner.id)]
        assert partners[0]["company_name"] == "Test Co"
        assert partners[0]["status"] == "active"
        assert partners[0]["clients_count"] == 0

        detail = await client.get(f"/api/v1/admin/partners/{partner.id}", headers=auth(super_admin_token))
        assert detail.status_code == 200
        assert detail.json()["manager_id"] == str(admin_user.id)

    async def test_manager_name_in_partners_list(self, client: AsyncClient, super_admin_token, admin_user, partner):
        await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        items = (await client.get("/api/v1/admin/partners", headers=auth(super_admin_token))).json()["items"]
        row = next(item for item in items if item["id"] == str(partner.id))
        assert row["manager_id"] == str(admin_user.id)
        assert row["manager_name"] == "integ_admin@test.com"

    async def test_reassign_moves_partner(
        self,
        client: AsyncClient,
        super_admin_token,
        admin_user,
        second_admin_user,
        partner,
    ):
        first = await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        assert [p["id"] for p in first.json()["partners"]] == [str(partner.id)]

        second = await client.put(
            f"/api/v1/admin/users/{second_admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        assert second.status_code == 200
        assert [p["id"] for p in second.json()["partners"]] == [str(partner.id)]

        old_admin = await client.get(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            headers=auth(super_admin_token),
        )
        assert old_admin.json()["partners"] == []

        detail = await client.get(f"/api/v1/admin/partners/{partner.id}", headers=auth(super_admin_token))
        assert detail.json()["manager_id"] == str(second_admin_user.id)

    async def test_unlimited_partners(self, client: AsyncClient, super_admin_token, admin_user):
        partner_ids = []
        for index in range(5):
            user = await _create_user(f"bulk_partner{index}@test.com", "password123", "partner")
            item = await _create_partner(user, company_name=f"Bulk {index}")
            partner_ids.append(str(item.id))

        resp = await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": partner_ids},
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 200
        assert len(resp.json()["partners"]) == 5

    async def test_detach_partner(self, client: AsyncClient, super_admin_token, admin_user, partner):
        await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        resp = await client.delete(
            f"/api/v1/admin/users/{admin_user.id}/partners/{partner.id}",
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 204

        listed = await client.get(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            headers=auth(super_admin_token),
        )
        assert listed.json()["partners"] == []

        detail = await client.get(f"/api/v1/admin/partners/{partner.id}", headers=auth(super_admin_token))
        assert detail.json()["manager_id"] is None
        assert detail.json()["manager_name"] is None

    async def test_detach_is_idempotent(self, client: AsyncClient, super_admin_token, admin_user, partner):
        resp = await client.delete(
            f"/api/v1/admin/users/{admin_user.id}/partners/{partner.id}",
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 204

    async def test_assign_unknown_partner(self, client: AsyncClient, super_admin_token, admin_user):
        resp = await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": ["00000000-0000-0000-0000-000000000000"]},
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 404

    async def test_unknown_admin(self, client: AsyncClient, super_admin_token):
        resp = await client.get(
            "/api/v1/admin/users/00000000-0000-0000-0000-000000000000/partners",
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 404

    async def test_partner_is_not_an_admin(self, client: AsyncClient, super_admin_token, partner):
        resp = await client.get(
            f"/api/v1/admin/users/{partner.user_id}/partners",
            headers=auth(super_admin_token),
        )
        assert resp.status_code == 404


class TestRegularAdminForbidden:
    async def test_list_forbidden(self, client: AsyncClient, admin_token, admin_user):
        resp = await client.get(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            headers=auth(admin_token),
        )
        assert resp.status_code == 403

    async def test_assign_forbidden(self, client: AsyncClient, admin_token, admin_user, partner):
        resp = await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(admin_token),
        )
        assert resp.status_code == 403

    async def test_detach_forbidden(self, client: AsyncClient, admin_token, admin_user, partner):
        resp = await client.delete(
            f"/api/v1/admin/users/{admin_user.id}/partners/{partner.id}",
            headers=auth(admin_token),
        )
        assert resp.status_code == 403

    async def test_partner_cannot_read(self, client: AsyncClient, partner_token, admin_user):
        resp = await client.get(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            headers=auth(partner_token),
        )
        assert resp.status_code == 403


class TestPartnerManagerContact:
    async def test_manager_is_null_without_assignment(self, client: AsyncClient, partner_token):
        resp = await client.get("/api/v1/profile/manager", headers=auth(partner_token))
        assert resp.status_code == 200
        assert resp.json() is None

    async def test_partner_sees_assigned_manager(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
        admin_user,
        partner,
    ):
        await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )

        resp = await client.get("/api/v1/profile/manager", headers=auth(partner_token))
        assert resp.status_code == 200
        manager = resp.json()
        assert manager["id"] == str(admin_user.id)
        assert manager["full_name"] == "integ_admin@test.com"
        assert manager["avatar_url"] is None
        for field in ("position", "phone", "working_hours", "telegram", "whatsapp", "bio"):
            assert field in manager

    async def test_detached_manager_disappears(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
        admin_user,
        partner,
    ):
        await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        await client.delete(
            f"/api/v1/admin/users/{admin_user.id}/partners/{partner.id}",
            headers=auth(super_admin_token),
        )
        resp = await client.get("/api/v1/profile/manager", headers=auth(partner_token))
        assert resp.json() is None

    async def test_staff_manager_is_null(self, client: AsyncClient, admin_token):
        resp = await client.get("/api/v1/profile/manager", headers=auth(admin_token))
        assert resp.status_code == 200
        assert resp.json() is None

    async def test_assignment_survives_client_creation(
        self,
        client: AsyncClient,
        super_admin_token,
        partner_token,
        admin_user,
        partner,
    ):
        """Закрепление не мешает обычной работе партнёра."""
        await client.put(
            f"/api/v1/admin/users/{admin_user.id}/partners",
            json={"partner_ids": [str(partner.id)]},
            headers=auth(super_admin_token),
        )
        created = await create_client(client, partner_token)
        assert created["id"]

        manager = (await client.get("/api/v1/profile/manager", headers=auth(partner_token))).json()
        assert manager["id"] == str(admin_user.id)
