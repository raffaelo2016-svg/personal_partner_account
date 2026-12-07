"""Нагрузочная проверка API интеграции на 100 000 клиентов.

Запускает приложение локально на отдельной базе, снимает первичный снимок
страницами по 500 и дельту, считает p95 и общее время.
"""

from __future__ import annotations

import json
import os
import statistics
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import httpx
import psycopg2

BACKEND = Path("/Users/anastasia/Desktop/Кабинет/work/real-cabinet/backend")
DB_URL_ASYNC = "postgresql+asyncpg://app:secret@127.0.0.1:55432/partner_cabinet_load"
DB_URL_SYNC = "postgresql://app:secret@127.0.0.1:55432/partner_cabinet_load"
API = "http://127.0.0.1:8001/api/integration/v1"
CLIENTS = 100_000
PARTNERS = 50
PAGE = 500


def seed() -> None:
    with psycopg2.connect(DB_URL_SYNC) as connection, connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM clients")
        if cursor.fetchone()[0] >= CLIENTS:
            print("seed: уже заполнено")
            return

        cursor.execute(
            "INSERT INTO users (id, email, hashed_password, role, is_active, "
            "is_legacy_shared, can_verify_clients, created_at, updated_at) "
            "SELECT gen_random_uuid(), 'load' || n || '@example.test', 'x', 'partner', "
            "true, false, false, now(), now() FROM generate_series(1, %s) n",
            (PARTNERS,),
        )
        cursor.execute(
            "INSERT INTO partners (id, user_id, company_name, director_name, inn, phone, "
            "court_fee_per_client, payment_term_days, status, partner_type, "
            "bitrix_sync_status, bitrix_collab_status, free_client_limit, created_at, updated_at) "
            "SELECT gen_random_uuid(), u.id, 'ООО Нагрузка ' || u.email, 'Тестов Тест', "
            "'3100009570', '+79000000000', 1500000, 10, 'active', 'legal', "
            "'not_scheduled', 'not_linked', 10, now(), now() "
            "FROM users u WHERE u.email LIKE 'load%@example.test'"
        )
        started = time.perf_counter()
        cursor.execute(
            "WITH p AS (SELECT id, row_number() OVER (ORDER BY id) rn FROM partners) "
            "INSERT INTO clients (id, partner_id, type, status, full_name, inn, case_number, "
            "document_preparation_mode, document_generation_data, bitrix_sync_status, "
            "created_at, updated_at) "
            "SELECT gen_random_uuid(), p.id, 'in_court', 'documents_collection', "
            "'Клиент Нагрузочный ' || i, lpad((100000000000 + i)::text, 12, '0'), NULL, "
            "'uritech', '{}'::json, 'not_scheduled', now(), now() "
            "FROM generate_series(1, %s) i JOIN p ON p.rn = (i %% %s) + 1",
            (CLIENTS, PARTNERS),
        )
        connection.commit()
        print(f"seed: {CLIENTS} клиентов за {time.perf_counter() - started:.1f} с")


def start_app() -> subprocess.Popen:
    env = os.environ | {
        "DATABASE_URL": DB_URL_ASYNC,
        "REDIS_URL": "redis://127.0.0.1:6379/0",
        "ENVIRONMENT": "development",
        "LOG_LEVEL": "WARNING",
        # Лимит 300/мин проверен отдельно (ответ 429 с Retry-After); для замера
        # времени страницы он не должен обрывать обход.
        "INTEGRATION_RATE_LIMIT_PER_MINUTE": "1000000",
    }
    process = subprocess.Popen(
        [
            str(BACKEND / ".venv/bin/python"),
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8001",
            "--log-level",
            "warning",
        ],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(60):
        try:
            urllib.request.urlopen("http://127.0.0.1:8001/health", timeout=2)
            return process
        except Exception:
            time.sleep(1)
    raise RuntimeError("приложение не поднялось")


def credential() -> str:
    sys.path.insert(0, str(BACKEND))
    from app.core.security import hash_password

    secret = "load-test-secret-value"
    with psycopg2.connect(DB_URL_SYNC) as connection, connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO integration_clients (client_id, name, secret_hash, scope_id, "
            "is_active, created_at, updated_at) VALUES ('load-test', 'Нагрузка', %s, "
            "'uriteh-clients-v1', true, now(), now()) "
            "ON CONFLICT (client_id) DO UPDATE SET secret_hash = excluded.secret_hash",
            (hash_password(secret),),
        )
        connection.commit()
    return secret


def p95(values: list[float]) -> float:
    ordered = sorted(values)
    index = max(0, int(round(0.95 * len(ordered))) - 1)
    return ordered[index]


def main() -> None:
    seed()
    app = start_app()
    try:
        secret = credential()
        with httpx.Client(base_url=API, timeout=60) as client:
            token = client.post(
                "/oauth/token",
                data={
                    "grant_type": "client_credentials",
                    "client_id": "load-test",
                    "client_secret": secret,
                },
            ).json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            started = time.perf_counter()
            cursor, pages, items = None, 0, 0
            sample_ids: list[str] = []
            latencies: list[float] = []
            snapshot_seconds = 0.0
            while True:
                params = {"limit": PAGE}
                if cursor:
                    params["cursor"] = cursor
                page_started = time.perf_counter()
                response = client.get("/clients/sync", params=params, headers=headers)
                response.raise_for_status()
                body = response.json()
                latencies.append((time.perf_counter() - page_started) * 1000)
                pages += 1
                items += len(body["items"])
                if not sample_ids and body["items"]:
                    sample_ids = [item["external_id"] for item in body["items"][:100]]
                if body["mode"] == "snapshot":
                    snapshot_seconds = (time.perf_counter() - started) if pages == 1 else snapshot_seconds
                if not body["has_more"]:
                    cursor = body["checkpoint_cursor"]
                    break
                cursor = body["next_cursor"]

            snapshot_total = time.perf_counter() - started
            print(
                f"snapshot: {items} записей, {pages} страниц, "
                f"{snapshot_total:.1f} с, p95 {p95(latencies):.0f} мс, "
                f"медиана {statistics.median(latencies):.0f} мс"
            )

            # 2 000 изменений: меняем ИНН у каждых пятидесятого клиента.
            with psycopg2.connect(DB_URL_SYNC) as connection, connection.cursor() as db:
                db.execute(
                    "UPDATE clients SET inn = lpad((200000000000 + s.rn)::text, 12, '0') "
                    "FROM (SELECT id, row_number() OVER (ORDER BY id) AS rn "
                    "      FROM clients ORDER BY id LIMIT 2000) s "
                    "WHERE clients.id = s.id"
                )
                connection.commit()

            delta_latencies: list[float] = []
            delta_items, delta_pages = 0, 0
            started = time.perf_counter()
            while True:
                params = {"limit": PAGE, "cursor": cursor}
                page_started = time.perf_counter()
                response = client.get("/clients/sync", params=params, headers=headers)
                response.raise_for_status()
                body = response.json()
                delta_latencies.append((time.perf_counter() - page_started) * 1000)
                delta_pages += 1
                delta_items += len(body["items"])
                if not body["has_more"]:
                    cursor = body["checkpoint_cursor"]
                    break
                cursor = body["next_cursor"]
            print(
                f"delta: {delta_items} записей, {delta_pages} страниц, "
                f"{time.perf_counter() - started:.1f} с, "
                f"p95 {p95(delta_latencies):.0f} мс"
            )

            empty = client.get(
                "/clients/sync", params={"limit": PAGE, "cursor": cursor}, headers=headers
            ).json()
            print(f"пустая дельта: {len(empty['items'])} записей, "
                  f"checkpoint {'есть' if empty['checkpoint_cursor'] else 'нет'}")

            batch_started = time.perf_counter()
            ids = sample_ids
            batch = client.post("/clients/batch-get", json={"external_ids": ids}, headers=headers)
            batch.raise_for_status()
            print(
                f"batch-get 100: {(time.perf_counter() - batch_started) * 1000:.0f} мс, "
                f"найдено {sum(1 for row in batch.json()['items'] if row['status'] == 'found')}"
            )

            print(json.dumps({"snapshot_p95_ms": round(p95(latencies)),
                              "delta_p95_ms": round(p95(delta_latencies))}))
    finally:
        app.terminate()
        app.wait(timeout=20)


if __name__ == "__main__":
    main()
