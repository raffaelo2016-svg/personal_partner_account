"""API агентского кабинета."""

import structlog
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.dependencies import require_role
from app.database import get_db
from app.models.agent import Agent, AgentAccrual
from app.models.client import Client
from app.models.news import NewsPost
from app.models.partner import Partner
from app.models.user import User
from app.schemas.agent import (
    AgentAccrualRead,
    AgentMe,
    AgentPartner,
    AgentProfile,
    AgentStats,
    PayoutRead,
    RequisitesUpdate,
)
from app.services import agent_service
from app.services.agent_campaign import NEWS_ID

logger = structlog.get_logger()

router = APIRouter(prefix="/agent", tags=["agent"])


async def _active_partner(db: AsyncSession, user: User, *, lock: bool = False) -> Partner:
    query = select(Partner).where(Partner.user_id == user.id, Partner.deleted_at.is_(None), Partner.status == "active")
    if lock:
        query = query.with_for_update(of=Partner)
    partner = await db.scalar(query)
    if partner is None:
        raise HTTPException(403, "Нет доступа к программе")
    return partner


@router.get("/program")
async def partner_program(
    user: User = Depends(require_role("partner")),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    partner = await _active_partner(db, user)
    agent = await agent_service.get_agent_by_user(db, user.id)
    news = await db.get(NewsPost, NEWS_ID)
    published = news is not None and news.status == "published"
    return {
        "status": agent.status if agent else "new",
        "news_id": str(NEWS_ID) if published else None,
        "show_banner": published and not agent and not partner.agent_banner_hidden,
    }


@router.put("/program/dismiss", status_code=204)
async def dismiss_agent_banner(
    user: User = Depends(require_role("partner")),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    partner = await _active_partner(db, user)
    partner.agent_banner_hidden = True
    await db.commit()


@router.post("/program/join", response_model=AgentProfile)
async def join_agent_program(
    user: User = Depends(require_role("partner")),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    # Serialize double clicks and concurrent requests from different devices.
    partner = await _active_partner(db, user, lock=True)
    agent = await agent_service.get_agent_by_user(db, user.id)
    if agent is None:
        agent = await agent_service.create_agent_profile(
            db,
            user,
            full_name=user.full_name or partner.director_name or partner.company_name,
            phone=user.phone or partner.phone,
            company_name=partner.company_name,
        )
    if agent.status != "active":
        raise HTTPException(403, "Доступ к агентской программе приостановлен")
    await db.commit()
    return _profile(agent)


async def get_current_agent(
    user: User = Depends(require_role("agent", "partner")),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
) -> Agent:
    if user.role == "partner":
        await _active_partner(db, user)
    agent = await agent_service.get_agent_by_user(db, user.id)
    if agent is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "AGENT_NOT_FOUND", "message": "Профиль агента не найден"},
        )
    if agent.status != "active":
        raise HTTPException(403, "Доступ к агентской программе приостановлен")
    return agent


def _referral_link(agent: Agent) -> str:
    """Ссылка агента: по умолчанию — регистрация партнёра с его кодом.

    Для отдельных агентов её можно временно переопределить через
    AGENT_REFERRAL_OVERRIDES (например, когда трафик ведёт на свой лендинг).
    """
    override = settings.agent_referral_overrides.get(agent.code.strip().upper())
    if override:
        return override
    base = settings.PUBLIC_APP_URL.rstrip("/")
    return f"{base}/register?agent={agent.code}"


def _profile(agent: Agent) -> AgentProfile:
    return AgentProfile(
        id=str(agent.id),
        code=agent.code,
        full_name=agent.full_name,
        phone=agent.phone,
        company_name=agent.company_name,
        status=agent.status,
        requisites_status=agent.requisites_status,
        requisites_recipient_type=agent.requisites_recipient_type,
        referral_link=_referral_link(agent),
    )


async def _stats(db: AsyncSession, agent_id) -> AgentStats:
    return AgentStats(**await agent_service.agent_stats(db, agent_id))


@router.get("/me", response_model=AgentMe)
async def agent_me(
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    return AgentMe(profile=_profile(agent), stats=await _stats(db, agent.id))


@router.get("/partners", response_model=list[AgentPartner])
async def agent_partners(
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    partners = await agent_service.list_agent_partners(db, agent.id)
    result: list[AgentPartner] = []
    for partner in partners:
        clients = (
            await db.execute(
                select(func.count(Client.id)).where(Client.partner_id == partner.id, Client.deleted_at.is_(None))
            )
        ).scalar_one()
        accrued = (
            await db.execute(
                select(func.coalesce(func.sum(AgentAccrual.amount), 0)).where(
                    AgentAccrual.partner_id == partner.id, AgentAccrual.status == "accrued"
                )
            )
        ).scalar_one()
        result.append(
            AgentPartner(
                id=str(partner.id),
                name=partner.company_name,
                status=partner.status,
                linked_at=partner.agent_linked_at,
                clients=int(clients),
                accrued=int(accrued),
            )
        )
    return result


@router.get("/accruals", response_model=list[AgentAccrualRead])
async def agent_accruals(
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    accruals = await agent_service.list_accruals(db, agent.id)
    return [
        AgentAccrualRead(
            id=str(a.id),
            client_ref=str(a.client_id)[:8],
            partner_name=a.partner.company_name if a.partner else "—",
            created_at=a.created_at,
            amount=a.amount,
            rate=a.rate,
            status=a.status,
            reason=a.reason,
            comment=a.comment,
        )
        for a in accruals
    ]


@router.get("/payouts", response_model=list[PayoutRead])
async def agent_payouts(
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    payouts = await agent_service.list_payouts(db, agent.id)
    return [
        PayoutRead(
            id=str(p.id),
            amount=p.amount,
            status=p.status,
            period=p.period,
            created_at=p.created_at,
            paid_at=p.paid_at,
            comment=p.comment,
        )
        for p in payouts
    ]


@router.post("/payouts", response_model=PayoutRead, status_code=201)
async def create_payout(
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    request = await agent_service.create_payout_request(db, agent)
    await db.commit()
    return PayoutRead(
        id=str(request.id),
        amount=request.amount,
        status=request.status,
        period=request.period,
        created_at=request.created_at,
        paid_at=request.paid_at,
        comment=request.comment,
    )


@router.put("/requisites", response_model=AgentProfile)
async def update_requisites(
    body: RequisitesUpdate,
    agent: Agent = Depends(get_current_agent),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    updated = await agent_service.save_requisites(db, agent, recipient_type=body.recipient_type, data=body.data)
    await db.commit()
    return _profile(updated)
