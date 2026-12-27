import uuid
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.client import Client
from app.models.partner import Partner
from app.models.task import Task
from app.models.user import User
from app.schemas.pagination import PaginatedResponse, PaginationParams
from app.schemas.task import (
    TaskChatRead,
    TaskCreate,
    TaskDetailRead,
    TaskFileRead,
    TaskManagerRead,
    TaskMessageCreate,
    TaskMessageRead,
    TaskRead,
    TaskReviewRequest,
    TaskStats,
    TaskStatusAction,
    TaskUpdate,
)
from app.services.bitrix_task_integration import apply_partner_status
from app.services.task_service import (
    TASK_FILE_MAX_SIZE_BYTES,
    create_task,
    delete_task,
    delete_task_file,
    download_task_file,
    get_task_detail,
    get_task_stats,
    get_urgent_tasks,
    list_client_task_files,
    list_task_chats,
    list_task_files,
    list_task_managers,
    list_task_messages,
    list_tasks,
    mark_task_chats_read,
    resend_task_message,
    retry_task_bitrix_sync,
    review_task,
    send_task_message,
    store_task_file,
    update_task,
)

router = APIRouter(prefix="/tasks", tags=["tasks"])


async def _resolve_partner_id(db: AsyncSession, user: User) -> str | None:
    """Return partner_id for partner users, None for admins."""
    if user.role in ("admin", "super_admin"):
        return None
    row = await db.execute(select(Partner).where(Partner.user_id == user.id, Partner.deleted_at.is_(None)))
    partner = row.scalar_one_or_none()
    if not partner:
        raise HTTPException(status_code=403, detail="Partner profile not found")
    return str(partner.id)


def _scope_partner(actual: str | None, requested: str | None) -> str | None:
    if actual and requested and actual != requested:
        raise HTTPException(status_code=403, detail="Access denied")
    return actual or requested


def _manager_scope(user: User, requested: str | None) -> str | None:
    """Обычный администратор всегда видит только своих партнёров.

    Суперадмин может выбрать ответственного в фильтре, а без выбора видит всех.
    """
    if user.role == "admin":
        return str(user.id)
    if user.role == "super_admin":
        if not requested:
            return None
        try:
            uuid.UUID(requested)
        except (ValueError, AttributeError, TypeError) as exc:
            raise HTTPException(status_code=422, detail="Invalid manager_id") from exc
        return requested
    return None


async def require_task_access(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
) -> None:
    """Не пускать обычного администратора к задаче чужого партнёра.

    Ответ 404, а не 403: не подтверждаем существование чужой задачи.
    Суперадмин и партнёр проверяются в самих обработчиках.
    """
    if current_user.role != "admin":
        return
    try:
        task_uuid = uuid.UUID(task_id)
    except (ValueError, AttributeError):
        return
    task = await db.get(Task, task_uuid, options=[selectinload(Task.partner), selectinload(Task.client)])
    if task is None:
        return
    partner = task.partner
    if partner is None and task.client is not None:
        # Старые задачи без partner_id определяют владельца через клиента.
        partner = await db.get(Partner, task.client.partner_id)
    manager_id = partner.manager_user_id if partner is not None else None
    if manager_id != current_user.id:
        raise HTTPException(status_code=404, detail="Task not found")


async def _assert_client_access(db: AsyncSession, user: User, client_id: str) -> None:
    """Файлы клиента доступны обычному администратору только по своим партнёрам."""
    if user.role != "admin":
        return
    try:
        client_uuid = uuid.UUID(client_id)
    except (ValueError, AttributeError):
        return
    client = await db.get(Client, client_uuid)
    if client is None:
        return
    partner = await db.get(Partner, client.partner_id)
    if partner is None or partner.manager_user_id != user.id:
        raise HTTPException(status_code=404, detail="Client not found")


@router.get("", response_model=PaginatedResponse[TaskRead])
async def list_tasks_endpoint(
    status: str | None = Query(None),  # noqa: B008
    priority: str | None = Query(None),  # noqa: B008
    assigned_to: str | None = Query(None),  # noqa: B008
    search: str | None = Query(None, max_length=100),  # noqa: B008
    client_id: str | None = Query(None),  # noqa: B008
    partner_id: str | None = Query(None),  # noqa: B008
    manager_id: str | None = Query(None),  # noqa: B008
    unassigned: bool = Query(False),  # noqa: B008
    pagination: PaginationParams = Depends(),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = _scope_partner(await _resolve_partner_id(db, current_user), partner_id)
    manager_scope = _manager_scope(current_user, manager_id)
    items, total = await list_tasks(
        db,
        partner_id=partner_id,
        client_id=client_id,
        status=status,
        priority=priority,
        assigned_to=assigned_to,
        manager_id=manager_scope,
        unassigned=unassigned and manager_scope is None,
        search=search,
        user_id=str(current_user.id),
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


@router.get("/stats", response_model=TaskStats)
async def tasks_stats_endpoint(
    assigned_to: str | None = Query(None),  # noqa: B008
    partner_id: str | None = Query(None),  # noqa: B008
    manager_id: str | None = Query(None),  # noqa: B008
    unassigned: bool = Query(False),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = _scope_partner(await _resolve_partner_id(db, current_user), partner_id)
    manager_scope = _manager_scope(current_user, manager_id)
    return await get_task_stats(
        db,
        partner_id=partner_id,
        assigned_to=assigned_to,
        manager_id=manager_scope,
        unassigned=unassigned and manager_scope is None,
    )


@router.get("/urgent", response_model=list[TaskRead])
async def urgent_tasks_endpoint(
    partner_id: str | None = Query(None),  # noqa: B008
    manager_id: str | None = Query(None),  # noqa: B008
    unassigned: bool = Query(False),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = _scope_partner(await _resolve_partner_id(db, current_user), partner_id)
    manager_scope = _manager_scope(current_user, manager_id)
    return await get_urgent_tasks(
        db,
        partner_id=partner_id,
        manager_id=manager_scope,
        unassigned=unassigned and manager_scope is None,
    )


@router.post("", response_model=TaskRead, status_code=201)
async def create_task_endpoint(
    body: TaskCreate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    admin_id = str(current_user.id) if current_user.role == "admin" else None
    result = await create_task(
        db,
        body,
        str(current_user.id),
        partner_id=partner_id,
        admin_id=admin_id,
    )
    await db.commit()
    return result


@router.get("/client-files/{client_id}", response_model=list[TaskFileRead])
async def client_task_files_endpoint(
    client_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    await _assert_client_access(db, current_user, client_id)
    return await list_client_task_files(
        db,
        client_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )


@router.get("/managers", response_model=list[TaskManagerRead])
async def task_managers_endpoint(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    if current_user.role not in ("admin", "super_admin"):
        return []
    manager_id = str(current_user.id) if current_user.role == "admin" else None
    return await list_task_managers(db, manager_id=manager_id)


@router.get("/task-chats", response_model=list[TaskChatRead])
async def task_chats_endpoint(
    search: str | None = Query(None, max_length=100),  # noqa: B008
    limit: int = Query(50, ge=1, le=200),  # noqa: B008
    offset: int = Query(0, ge=0),  # noqa: B008
    unread_only: bool = False,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    """Список «Чаты задач» для админки: только задачи с перепиской.

    Обычный администратор видит задачи своих партнёров — как и в «Задачах».
    Партнёру этот список не нужен: у него есть сами задачи.
    """
    if current_user.role not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Access denied")
    return await list_task_chats(
        db,
        manager_id=_manager_scope(current_user, None),
        search=search,
        user_id=str(current_user.id),
        limit=limit,
        offset=offset,
        unread_only=unread_only,
    )


@router.post("/task-chats/read-all", status_code=204)
async def read_all_task_chats_endpoint(
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    if current_user.role not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Access denied")
    await mark_task_chats_read(db, user_id=current_user.id, manager_id=_manager_scope(current_user, None))
    await db.commit()
    return Response(status_code=204)


@router.get("/{task_id}", response_model=TaskDetailRead, dependencies=[Depends(require_task_access)])
async def get_task_endpoint(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    return await get_task_detail(
        db,
        task_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )


@router.get("/{task_id}/files", response_model=list[TaskFileRead], dependencies=[Depends(require_task_access)])
async def task_files_endpoint(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    return await list_task_files(
        db,
        task_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )


@router.post(
    "/{task_id}/files",
    response_model=TaskFileRead,
    status_code=201,
    dependencies=[Depends(require_task_access)],
)
async def upload_task_file_endpoint(
    task_id: str,
    file: UploadFile = File(...),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    data = await file.read(TASK_FILE_MAX_SIZE_BYTES + 1)
    result = await store_task_file(
        db,
        task_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
        original_name=file.filename or "document",
        mime_type=file.content_type,
        data=data,
    )
    await db.commit()
    return result


@router.get("/{task_id}/files/{file_id}/download", dependencies=[Depends(require_task_access)])
async def download_task_file_endpoint(
    task_id: str,
    file_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    data, filename, mime_type = await download_task_file(
        db,
        task_id,
        file_id,
        partner_id=partner_id,
    )
    return Response(
        content=data,
        media_type=mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
            "Cache-Control": "no-store",
        },
    )


@router.delete("/{task_id}/files/{file_id}", status_code=204, dependencies=[Depends(require_task_access)])
async def delete_task_file_endpoint(
    task_id: str,
    file_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    await delete_task_file(
        db,
        task_id,
        file_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )
    await db.commit()


@router.get("/{task_id}/messages", response_model=list[TaskMessageRead], dependencies=[Depends(require_task_access)])
async def task_messages_endpoint(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await list_task_messages(
        db,
        task_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )
    await db.commit()
    return result


@router.post(
    "/{task_id}/messages",
    response_model=TaskMessageRead,
    status_code=201,
    dependencies=[Depends(require_task_access)],
)
async def send_task_message_endpoint(
    task_id: str,
    body: TaskMessageCreate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await send_task_message(
        db,
        task_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
        text=body.text,
        reply=body.reply,
    )
    await db.commit()
    return result


@router.post(
    "/{task_id}/messages/{message_id}/resend",
    response_model=TaskMessageRead,
    dependencies=[Depends(require_task_access)],
)
async def resend_task_message_endpoint(
    task_id: str,
    message_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await resend_task_message(
        db,
        task_id,
        message_id,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )
    await db.commit()
    return result


@router.post("/{task_id}/review", response_model=TaskDetailRead, dependencies=[Depends(require_task_access)])
async def review_task_endpoint(
    task_id: str,
    body: TaskReviewRequest,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await review_task(
        db,
        task_id,
        body.action,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )
    await db.commit()
    return result


@router.post("/{task_id}/status", response_model=TaskDetailRead, dependencies=[Depends(require_task_access)])
async def change_task_status_endpoint(
    task_id: str,
    body: TaskStatusAction,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    """Действие партнёра по задаче от ЮРИТЕХ: в работу, выполнено или отклонено."""
    partner_id = await _resolve_partner_id(db, current_user)
    result = await apply_partner_status(
        db,
        task_id,
        action=body.status,
        reject_reason=body.reject_reason,
        user_id=str(current_user.id),
        partner_id=partner_id,
    )
    await db.commit()
    return result


@router.post("/{task_id}/bitrix/retry", response_model=TaskRead, dependencies=[Depends(require_task_access)])
async def retry_task_bitrix_endpoint(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await retry_task_bitrix_sync(db, task_id, partner_id=partner_id)
    await db.commit()
    return result


@router.put("/{task_id}", response_model=TaskRead, dependencies=[Depends(require_task_access)])
async def update_task_endpoint(
    task_id: str,
    body: TaskUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    result = await update_task(db, task_id, body, partner_id=partner_id, user_id=str(current_user.id))
    await db.commit()
    return result


@router.delete("/{task_id}", status_code=204, dependencies=[Depends(require_task_access)])
async def delete_task_endpoint(
    task_id: str,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user: User = Depends(get_current_user),  # noqa: B008
):
    partner_id = await _resolve_partner_id(db, current_user)
    await delete_task(db, task_id, partner_id=partner_id)
    await db.commit()
