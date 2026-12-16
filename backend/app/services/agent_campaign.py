"""Анонс агентской программы. Отправка только по действию суперадминистратора."""

import asyncio
import hashlib
from email.message import EmailMessage
from html import escape
from uuid import UUID

import httpx
import structlog
from email_validator import EmailNotValidError, validate_email
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.news import AgentCampaignDelivery, NewsPost
from app.models.partner import Partner
from app.models.settings import NotificationPreference
from app.models.user import User
from app.services import email_service

logger = structlog.get_logger()
NEWS_ID = UUID("3a0a9061-e56a-4d62-98e0-33d25d35894a")
SUBJECT = "ЮРИТЕХ® — 1 000 ₽ за каждого клиента приглашённого партнёра"


def message_content() -> tuple[str, str]:
    base = settings.PUBLIC_APP_URL.rstrip("/")
    url = f"{base}/dashboard/news/{NEWS_ID}"
    intro = (
        "Мы запустили агентскую программу ЮРИТЕХ®. Пригласите знакомого юриста или юридическую компанию "
        "по своей персональной ссылке. За каждого клиента этого партнёра мы начислим вам 1 000 ₽, "
        "когда суд введёт процедуру банкротства."
    )
    example = (
        "Например, вы пригласили пять компаний. Если за месяц суд введёт процедуру банкротства "
        "у 20 клиентов каждой компании, ваше вознаграждение за этот месяц составит 100 000 ₽. "
        "Это пример расчёта, фактическая сумма зависит от числа таких дел."
    )
    terms = (
        "Коллеге достаточно один раз зарегистрироваться по вашей ссылке. Срок программы не ограничен. "
        "Статистика и история начислений доступны в кабинете агента. Выплаты — 15-го числа "
        "по заявкам, поданным до 14-го включительно после проверки реквизитов."
    )
    start = (
        "Откройте новость и нажмите «Стать агентом». Повторная регистрация не нужна. "
        "Кабинет партнёра останется доступен."
    )
    footer = "Чтобы отказаться от таких писем, напишите в чат поддержки в кабинете."
    text = "\n\n".join(
        [
            "Здравствуйте, коллеги!",
            intro,
            example,
            terms,
            start,
            f"Узнать условия программы — {url}",
            "Команда ЮРИТЕХ®",
            footer,
        ]
    )
    html = f"""<!doctype html><html lang="ru"><body style="margin:0;background:#f1f5fa">
<div style="max-width:620px;margin:24px auto;background:white;color:#122244;font:17px/1.5 Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">Рекомендуйте нас коллегам и получайте вознаграждение.</div>
<img src="{escape(base)}/materials/agent-news.webp" width="620" alt="Агентская программа ЮРИТЕХ®"
 style="display:block;width:100%;height:auto">
<div style="padding:16px 28px 26px">
<h2>Здравствуйте, коллеги!</h2><p>{intro}</p>
<p style="background:#edf5ff;padding:18px;border-radius:12px">{example}</p><p>{terms}</p><p>{start}</p>
<p style="margin:28px 0"><a href="{escape(url)}"
 style="display:inline-block;background:#173fda;color:white;font-weight:bold;text-decoration:none;
 padding:14px 22px;border-radius:10px">Узнать условия программы →</a></p>
<p>С уважением,<br>Команда ЮРИТЕХ®</p><p style="font-size:13px;color:#52617b">{footer}</p>
</div></div></body></html>"""
    return text, html


async def send_one(address: str, key: str) -> None:
    text, html = message_content()
    if settings.RESEND_API_KEY and settings.RESEND_FROM_EMAIL:
        async with httpx.AsyncClient(timeout=15.0) as client:
            result = await client.post(
                email_service.RESEND_EMAILS_URL,
                headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}", "Idempotency-Key": f"{NEWS_ID}-{key}"},
                json={
                    "from": settings.RESEND_FROM_EMAIL,
                    "to": [address],
                    "subject": SUBJECT,
                    "text": text,
                    "html": html,
                },
            )
            result.raise_for_status()
        return
    msg = EmailMessage()
    msg["Subject"] = SUBJECT
    msg["From"] = settings.SMTP_FROM_EMAIL or settings.SMTP_USERNAME
    msg["To"] = address
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    await asyncio.to_thread(email_service._send_message, msg)


async def audience(db: AsyncSession, *, reserve: bool = False):
    # Блокировка на время выбора адресата. Внешний вызов выполняется уже после commit.
    query = select(NewsPost).where(NewsPost.id == NEWS_ID, NewsPost.status == "published")
    post = await db.scalar(query.with_for_update() if reserve else query)
    if not post or not post.published_at:
        raise HTTPException(409, "Новость не опубликована")
    rows = await db.execute(
        select(User.id, User.email)
        .join(Partner, Partner.user_id == User.id)
        .outerjoin(NotificationPreference, NotificationPreference.user_id == User.id)
        .where(
            User.role == "partner",
            User.is_active.is_(True),
            Partner.status == "active",
            Partner.deleted_at.is_(None),
            Partner.created_at <= post.published_at,
            NotificationPreference.email_notifications.is_not(False),
        )
        .order_by(User.id)
    )
    deliveries = (await db.scalars(select(AgentCampaignDelivery))).all()
    used = {d.address_hash for d in deliveries}
    users = {d.user_id for d in deliveries}
    pending = []
    skipped = 0
    for uid, email in rows:
        try:
            address = validate_email(email.strip(), check_deliverability=False, allow_smtputf8=False).normalized
        except EmailNotValidError:
            skipped += 1
            continue
        key = hashlib.sha256(address.lower().encode()).hexdigest()
        if address.lower().split("@")[-1] in {"example.com", "example.org", "example.net"}:
            skipped += 1
            continue
        if key not in used and uid not in users:
            pending.append((uid, address, key))
            used.add(key)
    accepted = sum(d.status == "accepted" for d in deliveries)
    return pending, {
        "pending": len(pending),
        "accepted": accepted,
        "check": len(deliveries) - accepted,
        "skipped": skipped,
        "configured": bool(
            (settings.RESEND_API_KEY and settings.RESEND_FROM_EMAIL)
            or (settings.SMTP_HOST and (settings.SMTP_FROM_EMAIL or settings.SMTP_USERNAME))
        ),
    }


async def deliver_next(db: AsyncSession, actor: User):
    pending, counts = await audience(db, reserve=True)
    if not counts["configured"] or settings.AGENT_ACCRUAL_RATE != 100_000:
        raise HTTPException(409, "Проверьте почту и ставку агентской программы")
    if not pending:
        return counts
    uid, address, key = pending[0]
    record = AgentCampaignDelivery(user_id=uid, address_hash=key, status="sending")
    db.add(record)
    await db.commit()
    try:
        await send_one(address, key)
        record.status = "accepted"
        counts["accepted"] += 1
    except Exception as exc:
        # Не повторять автоматически после тайм-аута: провайдер мог уже принять письмо.
        record.status = "check"
        counts["check"] += 1
        logger.warning("agent_mail_check", error_type=type(exc).__name__, user_id=str(uid))
    counts["pending"] -= 1
    await db.commit()
    logger.info("agent_campaign_mail", actor=str(actor.id), user_id=str(uid), status=record.status)
    return counts
