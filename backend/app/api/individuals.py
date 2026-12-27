"""Separate, invitation-only client sessions. Never issue partner JWTs to individuals."""

import hashlib
import secrets
from datetime import UTC, date, datetime, timedelta
from pathlib import PurePath
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.core.dependencies import require_role, user_can_verify_clients
from app.core.rate_limit import limiter
from app.core.security import hash_password, verify_password
from app.database import get_db
from app.models.client import Client
from app.models.individual import Individual, IndividualDelivery, IndividualEvent
from app.models.team import Device
from app.models.user import User
from app.services import s3_service
from app.services.team_live import notify
from app.validation.files import MAX_FILE_SIZE_BYTES, has_valid_signature, mime_type_for_filename

DB = Annotated[AsyncSession, Depends(get_db)]
Admin = Annotated[User, Depends(require_role("admin"))]
COOKIE = "individual_session"
PATH = "/api/v1/individual"
STAGES = (
    "Сбор документов",
    "Подготовка заявления",
    "Заявление подано",
    "Рассмотрение заявления",
    "Реструктуризация",
    "Реализация имущества",
    "Завершение дела",
)


def no_cache(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(tags=["individuals"], dependencies=[Depends(no_cache)])


def now():
    return datetime.now(UTC)


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def require(condition, detail="Операция недоступна", status=409):
    if not condition:
        raise HTTPException(status, detail)


class Fields(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Create(Fields):
    kind: Literal["full", "au"]
    name: str = Field(min_length=2, max_length=250)
    email: EmailStr
    origin: str = Field(default="", max_length=150)
    client_id: UUID | None = None
    case_number: str = Field(default="", max_length=100)
    price: int | None = Field(default=None, gt=0, le=100_000_000)
    months: int | None = Field(default=None, ge=1, le=120)


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: SecretStr = Field(min_length=10, max_length=72)


class Registration(Login):
    token: SecretStr = Field(min_length=40, max_length=100)
    name: str = Field(min_length=2, max_length=250)
    phone: str = Field(pattern=r"^\+?[0-9]{10,15}$")


class Action(Fields):
    action: Literal[
        "reissue", "revoke", "approve", "payment", "stage", "message", "note", "request", "accept", "return", "activate"
    ]
    text: str = Field(default="", max_length=3000)
    due: date | None = None
    amount: int | None = Field(default=None, gt=0, le=100000000)
    reference: UUID | None = None
    signed: date | None = None
    nonce: UUID


class Message(Fields):
    text: str = Field(min_length=1, max_length=3000)
    nonce: UUID


def event(db, p, user, kind, text, **kwargs):
    entry = IndividualEvent(
        person_id=p.id, actor_id=user.id if user else None, kind=kind, text=text, created_at=now(), **kwargs
    )
    db.add(entry)
    return entry


async def commit_chat(db, p, entry):
    # Queue in the same transaction. A failed nonce must not issue a second push.
    if entry.actor_id is None and settings.TEAM_ENABLED and settings.TEAM_PUSH_PUBLIC:
        try:
            await db.flush()
        except IntegrityError as exc:
            await db.rollback()
            raise HTTPException(409, "Сообщение уже отправлено") from exc
        for device in await db.scalars(select(Device.id).where(Device.user_id == p.owner_id)):
            db.add(IndividualDelivery(event_id=entry.id, device=device, due=now() + timedelta(seconds=3)))
    await commit(db)
    await notify([p.owner_id], {"type": "client-chat"})


def invite(p):
    raw = secrets.token_urlsafe(32)
    p.invitation = digest(raw)
    p.invite_until = now() + timedelta(days=3)
    p.state = "invited"
    return raw


def staff_can_access(user, p):
    return p.owner_id == user.id or user_can_verify_clients(user)


async def staff_record(db, user, uid, lock=False):
    q = select(Individual).where(Individual.id == uid)
    p = await db.scalar(q.with_for_update() if lock else q)
    require(p and staff_can_access(user, p), "Запись не найдена", 404)
    return p


async def own_record(db, request, lock=False):
    token = request.cookies.get(COOKIE)
    require(token, "Войдите в кабинет", 401)
    q = select(Individual).where(
        Individual.session == digest(token),
        Individual.session_until > now(),
        Individual.state.in_(["review", "contract", "active"]),
    )
    person = await db.scalar(q.with_for_update() if lock else q)
    require(person, "Войдите в кабинет", 401)
    if lock:
        require(request.headers.get("x-individual-action") == "1", "Запрос отклонён", 403)
    return person


def summary(p):
    return dict(id=p.id, name=p.name, kind=p.kind, state=p.state, stage=p.stage, case_number=p.case_number)


async def view(db, p, user=None):
    if not user and p.state == "review":
        return {"state": "review"}
    out = summary(p)
    out["email"] = p.email
    out["phone"] = p.phone
    out["owner"] = await db.scalar(select(User.full_name).where(User.id == p.owner_id)) or "Специалист ЮРИТЕХ"
    if user:
        out.update(
            origin=p.origin,
            client_id=p.client_id,
            submitted_name=p.submitted_name,
            can_verify=user_can_verify_clients(user),
            invite_until=p.invite_until,
        )
    if p.kind == "full":
        out.update(
            price=p.price,
            months=p.months,
            paid=p.paid,
            agreement=p.agreement,
            first_due=p.first_due,
            signed_on=p.signed_on,
        )
    query = select(IndividualEvent).where(IndividualEvent.person_id == p.id)
    if not user:
        query = query.where(
            IndividualEvent.kind.in_(
                ["stage", "message", "chat_file", "request", "file", "payment", "accept", "return", "activate", "offer"]
            )
        )
    rows = await db.scalars(query.order_by(IndividualEvent.created_at.desc(), IndividualEvent.id.desc()))
    out["events"] = [
        dict(
            id=r.id,
            text=r.text,
            kind=r.kind,
            staff=r.actor_id is not None,
            when=r.created_at,
            due=r.due,
            reference=r.request_id,
        )
        for r in rows
    ]
    return out


async def commit(db):
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Запись или операция уже существует. Обновите список.") from exc


@router.get("/admin/individuals")
async def directory(
    db: DB, user: Admin, q: str = "", kind: Literal["full", "au"] | None = None, state: str = "", page: int = 1
):
    filters = [] if user_can_verify_clients(user) else [Individual.owner_id == user.id]
    counts = dict(
        (await db.execute(select(Individual.state, func.count()).where(*filters).group_by(Individual.state))).all()
    )
    if kind:
        filters.append(Individual.kind == kind)
    if state:
        filters.append(Individual.state == state)
    if q.strip():
        term = q.strip()[:120].lower()
        clauses = [
            func.lower(field).contains(term, autoescape=True)
            for field in (
                Individual.name,
                Individual.email,
                Individual.phone,
                Individual.case_number,
                Individual.agreement,
            )
        ]
        from sqlalchemy import or_

        filters.append(or_(*clauses))
    count = await db.scalar(select(func.count()).select_from(Individual).where(*filters))
    result = await db.execute(
        select(Individual, User.full_name)
        .join(User, User.id == Individual.owner_id)
        .where(*filters)
        .order_by(Individual.updated_at.desc(), Individual.id)
        .offset(min(max(page - 1, 0), 100000) * 25)
        .limit(25)
    )
    return dict(
        total=count,
        counts=counts,
        items=[dict(**summary(p), email=p.email, owner=owner, origin=p.origin) for p, owner in result],
    )


@router.post("/admin/individuals")
async def create(body: Create, db: DB, user: Admin):
    full = body.kind == "full"
    require(
        not full or (body.price and body.months and body.price >= body.months and not body.client_id),
        "Проверьте стоимость и срок договора",
    )
    require(full or body.origin, "Укажите источник")
    number = body.case_number
    if body.client_id:
        linked = await db.get(Client, body.client_id)
        require(
            linked and linked.deleted_at is None and linked.full_name.strip() == body.name, "Проверьте связь с делом"
        )
        number = linked.case_number or number
    p = Individual(
        id=uuid4(),
        owner_id=user.id,
        kind=body.kind,
        email=str(body.email).lower(),
        name=body.name,
        origin="ЮРИТЕХ" if full else body.origin,
        case_number=number or None,
        client_id=body.client_id,
        price=body.price if full else None,
        months=body.months if full else None,
        stage=STAGES[0 if full else 3],
    )
    token = invite(p)
    db.add(p)
    uid = p.id
    event(db, p, user, "invite", "Создано приглашение")
    await commit(db)
    return dict(id=uid, token=token)


@router.get("/admin/individuals/{uid}")
async def card(uid: UUID, db: DB, user: Admin):
    return await view(db, await staff_record(db, user, uid), user)


async def related(db, p, uid, kind):
    r = await db.get(IndividualEvent, uid) if uid else None
    require(r and r.person_id == p.id and r.kind == kind, "Проверьте документ")
    return r


@router.post("/admin/individuals/{uid}/actions")
async def act(uid: UUID, body: Action, db: DB, user: Admin):
    p = await staff_record(db, user, uid, True)
    op = body.action
    text = body.text
    token = None
    ref = None
    due = None
    if op == "reissue":
        require(p.state in ("invited", "revoked"))
        token = invite(p)
        text = "Ссылка перевыпущена"
    elif op == "revoke":
        require(p.state != "revoked")
        require(p.state in ("invited", "review") or user_can_verify_clients(user), "Нужно право проверки", 403)
        p.state = "revoked"
        p.invitation = p.session = p.password_hash = p.session_until = p.invite_until = None
        p.submitted_name = p.phone = None
        text = "Доступ отозван"
    elif op == "approve":
        require(user_can_verify_clients(user), "Нужно право проверки", 403)
        require(p.state == "review")
        p.state = "contract" if p.kind == "full" and not p.agreement else "active"
        text = "Личность проверена сотрудником"
    elif op == "activate":
        require(user_can_verify_clients(user), "Нужно право проверки", 403)
        require(p.state == "contract" and p.kind == "full" and not p.agreement)
        require(
            0 < len(text) <= 100
            and body.signed
            and body.due
            and body.due >= body.signed
            and body.signed <= now().date(),
            "Проверьте номер и даты",
        )
        doc = await related(db, p, body.reference, "file")
        require(doc.file_key, "Прикрепите договор")
        p.agreement = text
        p.signed_on = body.signed
        p.first_due = body.due
        p.state = "active"
        ref = doc.id
        text = "Зарегистрирован подписанный договор № " + text
    elif op == "payment":
        require(user.role == "super_admin", "Платежи отмечает старший администратор", 403)
        require(
            p.state == "active"
            and p.kind == "full"
            and p.agreement
            and body.amount
            and p.paid + body.amount <= p.price,
            "Проверьте остаток",
        )
        p.paid += body.amount
        text = f"Учтено {body.amount} ₽"
    elif op == "stage":
        require(p.state == "active" and text in STAGES)
        p.stage = text
    elif op in ("return", "accept"):
        doc = await related(db, p, body.reference, "file")
        require(p.state in ("active", "contract") and not doc.actor_id)
        ref = doc.id
        require(
            not await db.scalar(
                select(IndividualEvent.id).where(
                    IndividualEvent.request_id == ref, IndividualEvent.kind.in_(["accept", "return"])
                )
            ),
            "Ответ уже дан",
        )
        if op == "accept":
            text = "Принято · " + doc.text
        else:
            require(text, "Укажите причину")
            text = "На исправление · " + doc.text + " · " + text
    elif op == "request":
        require(p.state in ("active", "contract") and text and body.due, "Укажите запрос и срок")
        due = body.due
    elif op == "message":
        require(p.state in ("active", "contract") and text)
    else:
        require(op == "note" and text)
    entry = event(db, p, user, op, text, request_id=ref, due=due, nonce=body.nonce)
    p.updated_at = now()
    if op == "message":
        await commit_chat(db, p, entry)
    else:
        await commit(db)
    return {"token": token}


def set_session(p, resp):
    raw = secrets.token_urlsafe(32)
    p.session = digest(raw)
    p.session_until = now() + timedelta(hours=8)
    resp.set_cookie(
        COOKIE, raw, max_age=28800, httponly=True, secure=settings.COOKIE_SECURE, samesite="strict", path=PATH
    )


def password_value(body):
    pw = body.password.get_secret_value()
    require(len(pw.encode()) <= 72 and pw.strip(), "Пароль должен быть от 10 символов до 72 байт", 422)
    return pw


@router.post("/individual/register")
@limiter.limit("5/minute")
async def register(request: Request, response: Response, body: Registration, db: DB):
    q = select(Individual).where(
        Individual.invitation == digest(body.token.get_secret_value()),
        Individual.email == str(body.email).lower(),
        Individual.state == "invited",
        Individual.invite_until > now(),
    )
    p = await db.scalar(q.with_for_update())
    require(p, "Проверьте почту или запросите новое приглашение", 400)
    require(len(body.name.strip()) >= 2, "Укажите ФИО")
    p.password_hash = await run_in_threadpool(hash_password, password_value(body))
    p.phone = body.phone
    p.submitted_name = body.name.strip()
    p.invitation = p.invite_until = None
    p.state = "review"
    event(db, p, None, "register", "Анкета ожидает проверки")
    set_session(p, response)
    await commit(db)
    return {"state": "review"}


@router.post("/individual/login")
@limiter.limit("6/minute")
async def login(request: Request, response: Response, body: Login, db: DB):
    p = await db.scalar(select(Individual).where(Individual.email == str(body.email).lower()).with_for_update())
    pw = password_value(body)
    if not p or not p.password_hash:
        await run_in_threadpool(hash_password, pw)
        raise HTTPException(401, "Проверьте почту и пароль")
    require(await run_in_threadpool(verify_password, pw, p.password_hash), "Проверьте почту и пароль", 401)
    set_session(p, response)
    await commit(db)
    return {"ok": True}


@router.post("/individual/logout")
async def logout(request: Request, response: Response, db: DB):
    p = await own_record(db, request, True)
    p.session = p.session_until = None
    response.delete_cookie(COOKIE, path=PATH)
    await commit(db)
    return {"ok": True}


@router.get("/individual/me")
async def me(request: Request, db: DB):
    return await view(db, await own_record(db, request))


@router.post("/individual/message")
async def reply(request: Request, body: Message, db: DB):
    p = await own_record(db, request, True)
    require(p.state in ("active", "contract"), "Дождитесь проверки", 403)
    p.updated_at = now()
    entry = event(db, p, None, "message", body.text, nonce=body.nonce)
    await commit_chat(db, p, entry)
    return {"ok": True}


async def upload(db, p, user, file, offer, chat):
    require(not (offer and chat))
    require(p.state in ("active", "contract"), "Дождитесь подтверждения", 403)
    require(not offer or (user and p.state == "contract" and p.kind == "full"))
    filename = PurePath(file.filename or "").name
    ext = PurePath(filename).suffix.lower()
    require(ext in (".jpg", ".jpeg", ".pdf", ".png") and len(filename) <= 160, "Принимаются PDF, JPEG и PNG")
    payload = await file.read(MAX_FILE_SIZE_BYTES + 1)
    require(
        len(payload) <= MAX_FILE_SIZE_BYTES and has_valid_signature(payload, ext),
        "Проверьте формат и размер файла (до 10 МБ)",
    )
    key = await s3_service.upload_file_async(payload, filename, mime_type_for_filename(filename))
    entry = event(db, p, user, "offer" if offer else "chat_file" if chat else "file", filename, file_key=key)
    p.updated_at = now()
    if chat:
        await commit_chat(db, p, entry)
    else:
        await commit(db)
    return {"ok": True}


@router.post("/individual/files")
@limiter.limit("12/minute")
async def send_file(request: Request, file: UploadFile, db: DB, chat: bool = False):
    return await upload(db, await own_record(db, request, True), None, file, False, chat)


@router.post("/admin/individuals/{uid}/files")
async def attach(uid: UUID, file: UploadFile, db: DB, user: Admin, offer: bool = False, chat: bool = False):
    return await upload(db, await staff_record(db, user, uid, True), user, file, offer, chat)


async def download(db, p, file_id):
    require(p.state in ("active", "contract"), "Файл недоступен", 403)
    item = await db.get(IndividualEvent, file_id)
    require(
        item and item.person_id == p.id and item.kind in ("file", "offer", "chat_file") and item.file_key,
        "Файл не найден",
        404,
    )
    data = await s3_service.download_file_async(item.file_key)
    return Response(
        data,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": "attachment",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/individual/files/{file_id}")
async def get_file(file_id: UUID, request: Request, db: DB):
    return await download(db, await own_record(db, request), file_id)


@router.get("/admin/individuals/{uid}/files/{file_id}")
async def admin_download(uid: UUID, file_id: UUID, db: DB, user: Admin):
    return await download(db, await staff_record(db, user, uid), file_id)
