"""Схемы закрепления партнёров за персональным администратором."""

from uuid import UUID

from pydantic import BaseModel, Field


class ManagerAdminRead(BaseModel):
    """Карточка администратора в блоке «Партнёры»."""

    id: str
    full_name: str | None = None
    email: str
    position: str | None = None
    avatar_url: str | None = None


class ManagedPartnerRead(BaseModel):
    id: str
    company_name: str
    region: str | None = None
    status: str
    clients_count: int = 0


class AdminPartnersRead(BaseModel):
    admin: ManagerAdminRead
    partners: list[ManagedPartnerRead]


class PartnerIdsUpdate(BaseModel):
    """Состав партнёров администратора: добавляем/перезакрепляем перечисленных."""

    partner_ids: list[UUID] = Field(default_factory=list)
