"""Справочник арбитражных управляющих и выбор АУ в карточке клиента."""

import pytest
from httpx import AsyncClient

from tests.api_integration.conftest import auth, create_client


async def _create_manager(
    client: AsyncClient,
    token: str,
    *,
    full_name: str = "Петров Пётр Петрович",
    sro: str = "СРО «ПроРешение»",
    phone: str = "+79005554433",
    email: str = "au@example.com",
) -> dict:
    resp = await client.post(
        "/api/v1/admin/arbitration-managers",
        json={"full_name": full_name, "sro": sro, "phone": phone, "email": email},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


# ── Справочник ──


async def test_admin_reads_directory_but_cannot_change_it(client, super_admin_token, admin_token):
    created = await _create_manager(client, super_admin_token)
    assert created["full_name"] == "Петров Пётр Петрович"
    assert created["sro"] == "СРО «ПроРешение»"
    assert created["is_archived"] is False
    assert created["clients_count"] == 0

    listing = await client.get("/api/v1/admin/arbitration-managers", headers=auth(admin_token))
    assert listing.status_code == 200
    assert [item["id"] for item in listing.json()] == [created["id"]]

    create_as_admin = await client.post(
        "/api/v1/admin/arbitration-managers",
        json={"full_name": "Второй АУ"},
        headers=auth(admin_token),
    )
    assert create_as_admin.status_code == 403

    patch_as_admin = await client.patch(
        f"/api/v1/admin/arbitration-managers/{created['id']}",
        json={"phone": "+79001112233"},
        headers=auth(admin_token),
    )
    assert patch_as_admin.status_code == 403


async def test_super_admin_edits_manager_and_blank_fields_become_empty(client, super_admin_token):
    created = await _create_manager(client, super_admin_token, phone="  ", email="")

    assert created["phone"] is None
    assert created["email"] is None

    patched = await client.patch(
        f"/api/v1/admin/arbitration-managers/{created['id']}",
        json={"sro": "СРО «Развитие»", "phone": "+79001234567"},
        headers=auth(super_admin_token),
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["sro"] == "СРО «Развитие»"
    assert body["phone"] == "+79001234567"
    assert body["full_name"] == "Петров Пётр Петрович"


async def test_unused_manager_is_deleted_completely(client, super_admin_token):
    created = await _create_manager(client, super_admin_token, full_name="Временный АУ")

    resp = await client.delete(
        f"/api/v1/admin/arbitration-managers/{created['id']}",
        headers=auth(super_admin_token),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"id": created["id"], "action": "deleted", "clients_count": 0}

    listing = await client.get(
        "/api/v1/admin/arbitration-managers",
        params={"include_archived": "true"},
        headers=auth(super_admin_token),
    )
    assert created["id"] not in [item["id"] for item in listing.json()]


# ── Карточка клиента ──


async def test_admin_assigns_manager_and_partner_sees_them(client, partner_token, admin_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token, full_name="Сидоров С. С.")
    created = await create_client(client, partner_token)

    assigned = await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )
    assert assigned.status_code == 200, assigned.text
    body = assigned.json()
    assert body["arbitration_manager_id"] == manager["id"]
    assert body["arbitration_manager_name"] == "Сидоров С. С."

    partner_view = await client.get(f"/api/v1/clients/{created['id']}", headers=auth(partner_token))
    assert partner_view.status_code == 200
    assert partner_view.json()["arbitration_manager_name"] == "Сидоров С. С."


async def test_manager_can_be_cleared(client, partner_token, admin_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token)
    created = await create_client(client, partner_token)
    await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )

    cleared = await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": None},
        headers=auth(admin_token),
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["arbitration_manager_id"] is None
    assert cleared.json()["arbitration_manager_name"] is None


async def test_partner_cannot_assign_manager(client, partner_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token)
    created = await create_client(client, partner_token)

    forbidden = await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(partner_token),
    )
    assert forbidden.status_code == 403

    # В общем PUT партнёра поля нет: попытка передать его ничего не меняет.
    await client.put(
        f"/api/v1/clients/{created['id']}",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(partner_token),
    )
    partner_view = await client.get(f"/api/v1/clients/{created['id']}", headers=auth(partner_token))
    assert partner_view.json()["arbitration_manager_id"] is None


# ── Архив ──


async def test_manager_with_clients_is_archived_instead_of_deleted(
    client, partner_token, admin_token, super_admin_token
):
    manager = await _create_manager(client, super_admin_token)
    created = await create_client(client, partner_token)
    await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )

    resp = await client.delete(
        f"/api/v1/admin/arbitration-managers/{manager['id']}",
        headers=auth(super_admin_token),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"id": manager["id"], "action": "archived", "clients_count": 1}

    active_list = await client.get("/api/v1/admin/arbitration-managers", headers=auth(admin_token))
    assert manager["id"] not in [item["id"] for item in active_list.json()]

    full_list = await client.get(
        "/api/v1/admin/arbitration-managers",
        params={"include_archived": "true"},
        headers=auth(admin_token),
    )
    archived = next(item for item in full_list.json() if item["id"] == manager["id"])
    assert archived["is_archived"] is True
    assert archived["clients_count"] == 1

    # Клиент сохраняет назначение: ссылка на архивную запись не теряется.
    client_view = await client.get(f"/api/v1/admin/clients/{created['id']}", headers=auth(admin_token))
    assert client_view.json()["arbitration_manager_name"] == "Петров Пётр Петрович"


async def test_restored_manager_becomes_selectable_again(client, partner_token, admin_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token)
    created = await create_client(client, partner_token)
    await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )
    await client.delete(
        f"/api/v1/admin/arbitration-managers/{manager['id']}",
        headers=auth(super_admin_token),
    )

    restored = await client.post(
        f"/api/v1/admin/arbitration-managers/{manager['id']}/restore",
        headers=auth(super_admin_token),
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["is_archived"] is False

    active_list = await client.get("/api/v1/admin/arbitration-managers", headers=auth(super_admin_token))
    assert manager["id"] in [item["id"] for item in active_list.json()]


async def test_archived_manager_cannot_be_assigned(client, partner_token, admin_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token)
    created = await create_client(client, partner_token)
    await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )
    await client.delete(
        f"/api/v1/admin/arbitration-managers/{manager['id']}",
        headers=auth(super_admin_token),
    )

    another_client = await create_client(client, partner_token, full_name="Второй клиент")
    resp = await client.put(
        f"/api/v1/admin/clients/{another_client['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )
    assert resp.status_code == 400
    assert "архив" in resp.json()["detail"].lower()


# ── Фильтр списка клиентов ──


async def test_clients_filter_by_manager_and_unassigned(client, partner_token, admin_token, super_admin_token):
    manager = await _create_manager(client, super_admin_token, full_name="Орлов О. О.")
    assigned_client = await create_client(client, partner_token, full_name="Клиент с АУ")
    unassigned_client = await create_client(client, partner_token, full_name="Клиент без АУ")

    await client.put(
        f"/api/v1/admin/clients/{assigned_client['id']}/arbitration-manager",
        json={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )

    by_manager = await client.get(
        "/api/v1/admin/clients",
        params={"arbitration_manager_id": manager["id"]},
        headers=auth(admin_token),
    )
    assert by_manager.status_code == 200, by_manager.text
    assert [item["id"] for item in by_manager.json()["items"]] == [assigned_client["id"]]

    without_manager = await client.get(
        "/api/v1/admin/clients",
        params={"arbitration_manager_id": "none"},
        headers=auth(admin_token),
    )
    assert [item["id"] for item in without_manager.json()["items"]] == [unassigned_client["id"]]


async def test_clients_filter_rejects_unknown_manager_id(client, admin_token):
    resp = await client.get(
        "/api/v1/admin/clients",
        params={"arbitration_manager_id": "not-a-uuid"},
        headers=auth(admin_token),
    )
    assert resp.status_code == 400


async def test_assign_unknown_manager_returns_404(client, partner_token, admin_token):
    created = await create_client(client, partner_token)
    resp = await client.put(
        f"/api/v1/admin/clients/{created['id']}/arbitration-manager",
        json={"arbitration_manager_id": "2f0f9e2c-6d1b-4b6c-9f0e-1a2b3c4d5e6f"},
        headers=auth(admin_token),
    )
    assert resp.status_code == 404


@pytest.mark.parametrize("field", ["sro", "phone", "email"])
async def test_manager_blank_optional_fields_are_null(client, super_admin_token, field):
    created = await _create_manager(client, super_admin_token)
    patched = await client.patch(
        f"/api/v1/admin/arbitration-managers/{created['id']}",
        json={field: ""},
        headers=auth(super_admin_token),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()[field] is None
