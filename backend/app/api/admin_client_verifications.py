from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_client_verification
from app.database import get_db
from app.schemas.client import ClientRead
from app.schemas.client_verification import (
    ClientVerificationUpdate,
    VerificationQueue,
    VerificationSummary,
)
from app.services.client_service import get_verification_summary, list_verification_queue
from app.services.client_verification_service import set_client_verification

router = APIRouter(prefix="/admin/client-verifications", tags=["admin-client-verifications"])


@router.get("/summary", response_model=VerificationSummary)
async def verification_summary(
    search: str | None = Query(None, max_length=100),  # noqa: B008
    status: str | None = Query(None),  # noqa: B008
    stage: str | None = Query(None),  # noqa: B008
    partner_id: str | None = Query(None),  # noqa: B008
    type: str | None = Query(None),  # noqa: B008
    document_preparation_mode: Literal["uritech", "partner"] | None = Query(None),  # noqa: B008
    category: str | None = Query(None),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user=Depends(require_client_verification),  # noqa: B008
):
    total, checked, unchecked = await get_verification_summary(
        db,
        partner_id=partner_id,
        search=search,
        client_type=type,
        document_preparation_mode=document_preparation_mode,
        status=status,
        stage=stage,
        category=category,
    )
    return VerificationSummary(total=total, checked=checked, unchecked=unchecked)


@router.get("/queue", response_model=VerificationQueue)
async def verification_queue(
    search: str | None = Query(None, max_length=100),  # noqa: B008
    status: str | None = Query(None),  # noqa: B008
    sort: Literal["oldest", "newest"] = Query("oldest"),  # noqa: B008
    limit: int = Query(50, ge=1, le=100),  # noqa: B008
    offset: int = Query(0, ge=0),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
    _current_user=Depends(require_client_verification),  # noqa: B008
):
    items, total, checked, unchecked = await list_verification_queue(
        db,
        search=search,
        status=status,
        sort=sort,
        offset=offset,
        limit=limit,
    )
    return VerificationQueue(items=items, total=total, checked=checked, unchecked=unchecked)


@router.patch("/{client_id}", response_model=ClientRead)
async def update_client_verification(
    client_id: str,
    body: ClientVerificationUpdate,
    db: AsyncSession = Depends(get_db),  # noqa: B008
    current_user=Depends(require_client_verification),  # noqa: B008
):
    result = await set_client_verification(
        db,
        client_id,
        checked=body.checked,
        comment=body.comment,
        user=current_user,
    )
    await db.commit()
    return result
