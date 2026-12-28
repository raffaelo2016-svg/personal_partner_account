import hashlib
from datetime import UTC, datetime
from io import BytesIO
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_role, user_can_verify_clients
from app.core.exceptions import BadRequest, Forbidden
from app.database import get_db
from app.integrations.bitrix24.documents import schedule_file_creation
from app.models.file_upload import FileUpload
from app.models.notification import Notification
from app.models.partner import Partner
from app.schemas.arbitration_manager import ClientArbitrationManagerUpdate
from app.schemas.client import ClientCardUpdate, ClientRead, ClientUpdate
from app.schemas.finance import CourtFeeRead
from app.schemas.pagination import PaginatedResponse, PaginationParams
from app.services.audit import audit_log
from app.services.client_service import (
    get_client,
    list_clients,
    retry_client_bitrix_sync,
    set_client_arbitration_manager,
    update_client,
)
from app.services.document_generation_service import DOCUMENT_FILENAMES, DOCX_MIME_TYPE, generate_document
from app.services.finance_service import list_court_fees
from app.services.notification_service import create_notification
from app.services.s3_service import delete_file_async, upload_file_async
from app.services.status_catalog import STATUS_LABELS
from app.services.xlsx_export import Sheet, build_xlsx

router = APIRouter(prefix="/admin/clients", tags=["admin-clients"])

GENERATED_DOCUMENT_TYPES = {
    "application": "generated_application",
    "creditors": "generated_creditors",
    "inventory": "generated_inventory",
}

EXPORT_ROW_LIMIT = 50_000

# Подписи статусов берём из единого справочника, иначе экспорт разъезжается
# с остальным интерфейсом.
STATUS_LABELS_RU = STATUS_LABELS

TYPE_LABELS_RU = {"before_court": "До суда", "in_court": "В суде"}
PREPARATION_MODE_LABELS_RU = {"uritech": "Готовит ЮРИТЕХ", "partner": "Готовит партнёр"}


def _fmt_date(value) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def _fmt_datetime(value) -> str:
    return value.strftime("%d.%m.%Y %H:%M") if value else ""


def _export_row(index: int, c, *, can_verify: bool) -> list[object]:
    row: list[object] = [
        index,
        c.full_name,
        c.phone or "",
        c.email or "",
        TYPE_LABELS_RU.get(c.type, c.type),
        PREPARATION_MODE_LABELS_RU.get(c.document_preparation_mode, "") if c.type == "before_court" else "",
        STATUS_LABELS_RU.get(c.status, c.status),
        c.partner_name or "",
        c.region or "",
        c.arbitrage_court or "",
        c.case_number or "",
        c.arbitration_manager_name or "Не назначен",
        _fmt_date(c.court_procedure_date),
        c.inn or "",
        c.snils or "",
        _fmt_date(c.date_of_birth),
        c.registration_address or "",
        _fmt_date(c.created_at),
        _fmt_date(c.updated_at),
        c.bitrix_contact_id or "",
        c.bitrix_deal_id or "",
    ]
    if can_verify:
        v = c.verification
        row.extend(
            [
                "Да" if v else "Нет",
                _fmt_datetime(v.checked_at) if v else "",
                (v.checked_by_name or "") if v else "",
                (v.comment or "") if v else "",
            ]
        )
    return row


@router.get("", response_model=PaginatedResponse[ClientRead])
async def list_all_clients(
    search: str | None = Query(None, max_length=100),  # noqa: B008
    type: str | None = Query(None),  # noqa: B008
    document_preparation_mode: Literal["uritech", "partner"] | None = Query(None),  # noqa: B008
    status: str | None = Query(None),  # noqa: B008
    stage: str | None = Query(None),  # noqa: B008
    partner_id: str | None = Query(None),  # noqa: B008
    category: str | None = Query(None, pattern="^(active|all|completed)$"),  # noqa: B008
    verification: str | None = Query(None, pattern="^(checked|unchecked)$"),  # noqa: B008
    arbitration_manager_id: str | None = Query(None),  # noqa: B008
    pagination: PaginationParams = Depends(),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    can_verify = user_can_verify_clients(current_user)
    if verification and not can_verify:
        raise Forbidden("Проверка клиентов недоступна для этой учётной записи")
    items, total = await list_clients(
        db,
        partner_id=partner_id,
        search=search,
        client_type=type,
        document_preparation_mode=document_preparation_mode,
        status=status,
        stage=stage,
        # «active» — без завершённых, «completed» — только они, «all» — все.
        category=category,
        verification=verification,
        arbitration_manager_id=arbitration_manager_id,
        with_verification=can_verify,
        offset=pagination.offset,
        limit=pagination.page_size,
    )
    pages = (total + pagination.page_size - 1) // pagination.page_size if total > 0 else 0
    return PaginatedResponse(
        items=items,
        total=total,
        page=pagination.page,
        pages=pages,
        page_size=pagination.page_size,
    )


@router.get("/export")
async def export_all_clients(  # noqa: PLR0913
    search: str | None = Query(None, max_length=100),  # noqa: B008
    type: str | None = Query(None),  # noqa: B008
    document_preparation_mode: Literal["uritech", "partner"] | None = Query(None),  # noqa: B008
    status: str | None = Query(None),  # noqa: B008
    stage: str | None = Query(None),  # noqa: B008
    partner_id: str | None = Query(None),  # noqa: B008
    category: str | None = Query(None),  # noqa: B008
    verification: str | None = Query(None, pattern="^(checked|unchecked)$"),  # noqa: B008
    arbitration_manager_id: str | None = Query(None),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    """Выгрузка клиентов в XLSX с учётом текущих фильтров списка."""
    can_verify = user_can_verify_clients(current_user)
    if verification and not can_verify:
        raise Forbidden("Проверка клиентов недоступна для этой учётной записи")
    items, total = await list_clients(
        db,
        partner_id=partner_id,
        search=search,
        client_type=type,
        document_preparation_mode=document_preparation_mode,
        status=status,
        stage=stage,
        category=category,
        verification=verification,
        arbitration_manager_id=arbitration_manager_id,
        with_verification=can_verify,
        offset=0,
        limit=EXPORT_ROW_LIMIT,
    )

    client_rows = [_export_row(index, c, can_verify=can_verify) for index, c in enumerate(items, start=1)]

    status_counts: dict[str, int] = {}
    for c in items:
        status_counts[c.status] = status_counts.get(c.status, 0) + 1

    summary_rows: list[list[object]] = [
        ["Всего клиентов в выгрузке", len(items)],
        ["Всего по фильтру (до ограничения строк)", total],
    ]
    for key in STATUS_LABELS_RU:
        if status_counts.get(key):
            summary_rows.append([STATUS_LABELS_RU[key], status_counts[key]])
    if can_verify:
        checked_count = sum(1 for c in items if c.verification)
        summary_rows.append(["Проверено", checked_count])
        summary_rows.append(["Не проверено", len(items) - checked_count])
    summary_rows.append([])
    summary_rows.append(["Ограничение выгрузки, строк", EXPORT_ROW_LIMIT])
    if search:
        summary_rows.append(["Фильтр: поиск", search])
    if partner_id:
        summary_rows.append(["Фильтр: партнёр", partner_id])
    if status:
        summary_rows.append(["Фильтр: статус", STATUS_LABELS_RU.get(status, status)])
    if document_preparation_mode:
        summary_rows.append(["Фильтр: кто готовит в суд", PREPARATION_MODE_LABELS_RU[document_preparation_mode]])
    if verification:
        summary_rows.append(["Фильтр: проверка", "Проверенные" if verification == "checked" else "Не проверенные"])
    if arbitration_manager_id:
        manager_label = "Не назначен"
        if arbitration_manager_id != "none":
            manager_label = (
                next(
                    (c.arbitration_manager_name for c in items if c.arbitration_manager_id == arbitration_manager_id),
                    None,
                )
                or arbitration_manager_id
            )
        summary_rows.append(["Фильтр: арбитражный управляющий", manager_label])

    columns = [
        ("№", 6),
        ("ФИО", 34),
        ("Телефон", 16),
        ("Email", 24),
        ("Тип", 12),
        ("Кто готовит в суд", 22),
        ("Статус", 30),
        ("Партнёр", 28),
        ("Регион", 26),
        ("Суд", 30),
        ("Номер дела", 20),
        ("Арбитражный управляющий", 30),
        ("Дата процедуры", 15),
        ("ИНН", 14),
        ("СНИЛС", 16),
        ("Дата рождения", 14),
        ("Адрес регистрации", 40),
        ("Создан", 12),
        ("Обновлён", 12),
        ("Bitrix контакт", 16),
        ("Bitrix сделка", 16),
    ]
    if can_verify:
        columns.extend(
            [
                ("Проверен", 12),
                ("Дата проверки", 18),
                ("Кто проверил", 28),
                ("Комментарий", 46),
            ]
        )

    content = build_xlsx(
        [
            Sheet(
                name="Клиенты",
                columns=columns,
                rows=client_rows,
            ),
            Sheet(
                name="Сводка",
                columns=[("Показатель", 46), ("Значение", 22)],
                rows=summary_rows,
            ),
        ]
    )

    audit_log(
        action="export_clients",
        user_id=str(current_user.id),
        target_type="client",
        details={
            "rows": len(items),
            "total": total,
            "filters": {
                "search": bool(search),
                "document_preparation_mode": document_preparation_mode,
                "status": status,
                "partner_id": partner_id,
                "type": type,
                "category": category,
                "verification": verification,
                "arbitration_manager_id": arbitration_manager_id,
            },
        },
    )

    filename = f"clients_{datetime.now(UTC).strftime('%Y-%m-%d')}.xlsx"
    return StreamingResponse(
        BytesIO(content),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )


@router.get("/{client_id}", response_model=ClientRead)
async def get_any_client(
    client_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    return await get_client(db, client_id, with_verification=user_can_verify_clients(current_user))


@router.get("/{client_id}/fees", response_model=PaginatedResponse[CourtFeeRead])
async def client_fees(
    client_id: str,
    pagination: PaginationParams = Depends(),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user=Depends(require_role("admin")),  # noqa: B008
):
    items, total = await list_court_fees(
        db,
        client_id=client_id,
        offset=pagination.offset,
        limit=pagination.page_size,
    )
    pages = (total + pagination.page_size - 1) // pagination.page_size if total > 0 else 0
    return PaginatedResponse(
        items=items,
        total=total,
        page=pagination.page,
        pages=pages,
        page_size=pagination.page_size,
    )


@router.put("/{client_id}", response_model=ClientRead)
async def update_any_client(
    client_id: str,
    body: ClientUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    result = await update_client(
        db,
        client_id,
        body,
        with_verification=user_can_verify_clients(current_user),
        user_id=str(current_user.id),
    )
    await db.commit()
    return result


@router.put("/{client_id}/arbitration-manager", response_model=ClientRead)
async def set_client_arbitration_manager_endpoint(
    client_id: str,
    body: ClientArbitrationManagerUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    """Выбор АУ в карточке клиента; ``null`` снимает назначение."""
    result = await set_client_arbitration_manager(
        db,
        client_id,
        body.arbitration_manager_id,
        with_verification=user_can_verify_clients(current_user),
        user_id=str(current_user.id),
    )
    await db.commit()
    return result


@router.put("/{client_id}/card", response_model=ClientRead)
async def update_client_card(
    client_id: str,
    body: ClientCardUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("super_admin")),  # noqa: B008
):
    """Полная правка данных карточки клиента: только для суперадминистратора.

    Обычные администраторы по-прежнему меняют статус, номер дела и дату
    процедуры, а данные анкеты — в разделе подготовки документов. Этот
    маршрут нужен, чтобы суперадмин мог исправить любую карточку напрямую.
    """
    result = await update_client(
        db,
        client_id,
        body,
        with_verification=user_can_verify_clients(current_user),
        user_id=str(current_user.id),
    )
    await db.commit()
    return result


@router.post("/{client_id}/documents/{document_kind}")
async def generate_uritech_document(
    client_id: str,
    document_kind: Literal["application", "creditors", "inventory"],
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    client = await get_client(db, client_id)
    if client.type != "before_court" or client.document_preparation_mode != "uritech":
        raise BadRequest("Подготовка документов ЮРИТЕХ не выбрана для этого клиента")

    content = generate_document(document_kind, client, client.document_generation_data)
    filename = DOCUMENT_FILENAMES[document_kind]
    document_type = GENERATED_DOCUMENT_TYPES[document_kind]
    content_sha256 = hashlib.sha256(content).hexdigest()
    existing = await db.scalar(
        select(FileUpload).where(
            FileUpload.client_id == client_id,
            FileUpload.content_sha256 == content_sha256,
        )
    )
    uploaded_s3_key: str | None = None

    try:
        if existing is None:
            uploaded_s3_key = await upload_file_async(content, filename, DOCX_MIME_TYPE)
            record = FileUpload(
                client_id=client_id,
                document_type=document_type,
                original_name=filename,
                s3_key=uploaded_s3_key,
                size=len(content),
                mime_type=DOCX_MIME_TYPE,
                content_sha256=content_sha256,
            )
            db.add(record)
            await db.flush()
            await schedule_file_creation(db, record)
        else:
            existing.document_type = document_type
            existing.original_name = filename
            await db.flush()

        generated_types = set(
            await db.scalars(
                select(FileUpload.document_type).where(
                    FileUpload.client_id == client_id,
                    FileUpload.document_type.in_(GENERATED_DOCUMENT_TYPES.values()),
                )
            )
        )
        if generated_types == set(GENERATED_DOCUMENT_TYPES.values()):
            partner = await db.get(Partner, client.partner_id)
            notification_link = f"/dashboard/clients/{client.id}#client-files"
            notification_exists = (
                await db.scalar(
                    select(Notification.id).where(
                        Notification.user_id == partner.user_id,
                        Notification.type == "court_documents_ready",
                        Notification.link == notification_link,
                    )
                )
                if partner
                else None
            )
            if partner and notification_exists is None:
                await create_notification(
                    db,
                    user_id=str(partner.user_id),
                    notif_type="court_documents_ready",
                    title="Документы клиента подготовлены",
                    message=f"Комплект документов для клиента «{client.full_name}» доступен в карточке.",
                    link=notification_link,
                )

        await db.commit()
    except Exception:
        await db.rollback()
        if uploaded_s3_key is not None:
            await delete_file_async(uploaded_s3_key)
        raise

    audit_log(
        action="generate_court_document",
        user_id=str(current_user.id),
        target_id=str(client.id),
        target_type="client",
        details={"document_kind": document_kind},
    )
    return StreamingResponse(
        BytesIO(content),
        media_type=DOCX_MIME_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )


@router.post("/{client_id}/bitrix/retry", response_model=ClientRead)
async def retry_client_bitrix(
    client_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_role("admin")),  # noqa: B008
):
    result = await retry_client_bitrix_sync(
        db,
        client_id,
        with_verification=user_can_verify_clients(current_user),
    )
    await db.commit()
    return result
