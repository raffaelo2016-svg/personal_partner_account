"""Задачи: видимость и фильтр по ответственному администратору партнёра."""

from httpx import AsyncClient

from tests.api_integration.conftest import auth, create_client, create_task


async def assign_partners(
    client: AsyncClient,
    super_admin_token: str,
    admin_id,
    partner_ids,
) -> None:
    resp = await client.put(
        f"/api/v1/admin/users/{admin_id}/partners",
        json={"partner_ids": [str(partner_id) for partner_id in partner_ids]},
        headers=auth(super_admin_token),
    )
    assert resp.status_code == 200, resp.text


class TestAdminTaskScope:
    async def test_admin_sees_only_own_partner_tasks(
        self,
        client: AsyncClient,
        setup_db,
        super_admin_token,
        admin_token,
        second_admin_token,
        admin_user,
        second_admin_user,
        partner,
        partner2,
        partner_token,
        partner_token2,
    ):
        await assign_partners(client, super_admin_token, admin_user.id, [partner.id])
        await assign_partners(client, super_admin_token, second_admin_user.id, [partner2.id])

        own_client = await create_client(client, partner_token)
        await create_task(client, partner_token, own_client["id"], title="Моя задача")
        foreign_client = await create_client(client, partner_token2, full_name="Чужой клиент")
        await create_task(client, partner_token2, foreign_client["id"], title="Чужая задача")

        own = await client.get("/api/v1/tasks", headers=auth(admin_token))
        assert own.status_code == 200
        own_items = own.json()["items"]
        assert [item["title"] for item in own_items] == ["Моя задача"]
        assert own_items[0]["manager_id"] == str(admin_user.id)
        assert own_items[0]["manager_name"] == "integ_admin@test.com"

        other = await client.get("/api/v1/tasks", headers=auth(second_admin_token))
        assert [item["title"] for item in other.json()["items"]] == ["Чужая задача"]

        stats = await client.get("/api/v1/tasks/stats", headers=auth(admin_token))
        assert stats.status_code == 200
        assert stats.json()["total"] == 1

    async def test_admin_cannot_open_or_edit_foreign_task(
        self,
        client: AsyncClient,
        setup_db,
        super_admin_token,
        admin_token,
        admin_user,
        partner2,
        partner_token2,
    ):
        await assign_partners(client, super_admin_token, admin_user.id, [])
        foreign_client = await create_client(client, partner_token2, full_name="Чужой клиент")
        foreign_task = await create_task(client, partner_token2, foreign_client["id"])

        detail = await client.get(f"/api/v1/tasks/{foreign_task['id']}", headers=auth(admin_token))
        assert detail.status_code == 404

        update = await client.put(
            f"/api/v1/tasks/{foreign_task['id']}",
            json={"title": "Изменено"},
            headers=auth(admin_token),
        )
        assert update.status_code == 404

    async def test_admin_cannot_create_task_for_foreign_partner(
        self,
        client: AsyncClient,
        setup_db,
        admin_token,
        partner2,
    ):
        resp = await client.post(
            "/api/v1/tasks",
            json={"partner_id": str(partner2.id), "title": "Чужая задача"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 403


class TestSuperAdminTaskFilter:
    async def test_filter_by_responsible_and_unassigned(
        self,
        client: AsyncClient,
        setup_db,
        super_admin_token,
        admin_user,
        partner,
        partner2,
        partner_token,
        partner_token2,
    ):
        await assign_partners(client, super_admin_token, admin_user.id, [partner.id])

        managed_client = await create_client(client, partner_token)
        await create_task(client, partner_token, managed_client["id"], title="У ответственного")
        unassigned_client = await create_client(client, partner_token2, full_name="Без ответственного")
        await create_task(client, partner_token2, unassigned_client["id"], title="Без ответственного")

        by_manager = await client.get(
            "/api/v1/tasks",
            params={"manager_id": str(admin_user.id)},
            headers=auth(super_admin_token),
        )
        assert by_manager.status_code == 200
        assert [item["title"] for item in by_manager.json()["items"]] == ["У ответственного"]

        unassigned = await client.get(
            "/api/v1/tasks",
            params={"unassigned": "true"},
            headers=auth(super_admin_token),
        )
        assert unassigned.status_code == 200
        assert [item["title"] for item in unassigned.json()["items"]] == ["Без ответственного"]

        managers = await client.get("/api/v1/tasks/managers", headers=auth(super_admin_token))
        assert managers.status_code == 200
        assert [manager["id"] for manager in managers.json()] == [str(admin_user.id)]
