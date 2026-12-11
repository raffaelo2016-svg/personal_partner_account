import html
from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class ChatRoomRead(BaseModel):
    id: str
    partner_id: str
    type: str
    created_at: datetime
    last_message: str | None = None
    last_message_at: datetime | None = None
    unread_count: int = 0
    partner_name: str | None = None
    partner_avatar_url: str | None = None
    manager_name: str | None = None

    model_config = {"from_attributes": True}


class ChatMessageReplyCreate(BaseModel):
    """Ссылка на фрагмент сообщения, на который отвечают.

    ``snippet`` — уже видимый текст выделения (без HTML-экранирования):
    сервер сохраняет его снимком. ``selection_start``/``selection_end`` —
    границы фрагмента в тексте сообщения, нужны только для подсветки.
    """

    message_id: str = Field(min_length=1, max_length=64)
    snippet: str = Field(default="", max_length=1000)
    selection_start: int | None = Field(default=None, ge=0)
    selection_end: int | None = Field(default=None, ge=0)


class ChatMessageCreate(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    reply: ChatMessageReplyCreate | None = None

    @field_validator("text")
    @classmethod
    def _escape_html(cls, v: str) -> str:
        # Escape HTML to prevent stored XSS; frontend should still escape on render.
        return html.escape(v.strip(), quote=True)


class ChatReactionRead(BaseModel):
    """Сводка по одному эмодзи на сообщении.

    ``me`` — реагировал ли этот эмодзи текущий зритель; считается
    на стороне сервера, поэтому у каждого участника он свой.
    """

    emoji: str
    count: int
    me: bool = False


class ChatReactionToggle(BaseModel):
    """Тело запроса переключения реакции.

    Формат эмодзи проверяет сервис: невалидный, пустой или отсутствующий
    эмодзи — это 400, а не 422.
    """

    emoji: str | None = None


class ChatMessageReactionsRead(BaseModel):
    """Ответ на переключение реакции: актуальная сводка по сообщению."""

    message_id: str
    reactions: list[ChatReactionRead] = Field(default_factory=list)


class ChatMessageReplyRead(BaseModel):
    """Цитата в сообщении.

    ``message_id`` пустой, если оригинала больше нет. ``deleted`` — оригинал
    удалён (мягко) или недоступен: цитата остаётся читаемой, но перейти некуда.
    """

    message_id: str | None = None
    author_name: str | None = None
    snippet: str | None = None
    selection_start: int | None = None
    selection_end: int | None = None
    attachment_filename: str | None = None
    deleted: bool = False


class ChatMessageRead(BaseModel):
    id: str
    room_id: str
    sender_id: str | None = None
    sender_type: str
    sender_name: str | None = None
    sender_avatar_url: str | None = None
    text: str
    delivery_status: str  # sent, delivered, read
    bitrix_sync_status: str
    bitrix_sync_error_code: str | None = None
    bitrix_message_id: str | None = None
    attachment_url: str | None = None
    attachment_filename: str | None = None
    attachment_size: int | None = None
    attachment_mime_type: str | None = None
    created_at: datetime
    deleted_at: datetime | None = None
    reactions: list[ChatReactionRead] = Field(default_factory=list)
    reply: ChatMessageReplyRead | None = None

    model_config = {"from_attributes": True}


class ChatMessageEventRead(BaseModel):
    id: str
    room_id: str
    chat_message_id: str | None = None
    bitrix_message_id: str
    event_type: str
    actor_id: str | None = None
    event_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class ChatMessageSearchRead(BaseModel):
    """Страница совпадений поиска по переписке и их общее число.

    ``total`` считается по всей комнате, а ``items`` — только текущая
    страница: интерфейс показывает «Найдено N» и догружает остальное.
    """

    query: str
    total: int
    items: list[ChatMessageRead] = Field(default_factory=list)
