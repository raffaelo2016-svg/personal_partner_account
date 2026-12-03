"""Снимок цитаты для сообщений чата и обсуждения задачи.

Цитата — это ответ на фрагмент текста или на файл в сообщении. Хранится
отдельно от ``text`` и только в кабинете: в Битрикс24 она не уходит и оттуда
не приходит. Автор и фрагмент сохраняются на момент отправки, поэтому
цитата остаётся читаемой, даже если оригинал удалят.
"""

from __future__ import annotations

REPLY_SNIPPET_MAX_LENGTH = 1000
REPLY_FALLBACK_SNIPPET_LENGTH = 300

# Подписи, если у автора оригинала нет имени (системные и ботовые сообщения).
AUTHOR_FALLBACK_NAMES = {
    "user": "Партнёр",
    "admin": "Сотрудник",
    "bot": "Нейропомощник",
    "system": "ЮРИТЕХ",
}


def author_label(sender_type: str | None) -> str:
    """Подпись автора, когда профиль не дал имени."""
    return AUTHOR_FALLBACK_NAMES.get(sender_type or "", "Участник")


def utf16_length(value: str) -> int:
    """Длина строки так, как её считает браузер (UTF-16 code units)."""
    return len(value.encode("utf-16-le")) // 2


def prepare_snippet(snippet: str | None, source_text: str | None) -> str:
    """Текст цитаты: выделенное человеком, иначе начало сообщения.

    Пробелы по краям убираем: они не видны в плашке, но сдвигают границы
    подсветки. Внутренние переносы оставляем — в пузыре они схлопнутся.
    """
    clean = (snippet or "").strip()
    if clean:
        return clean[:REPLY_SNIPPET_MAX_LENGTH]
    fallback = (source_text or "").strip()
    return fallback[:REPLY_FALLBACK_SNIPPET_LENGTH]


def prepare_offsets(
    snippet: str,
    start: int | None,
    end: int | None,
) -> tuple[int | None, int | None]:
    """Границы выделения в тексте оригинала.

    Нужны только для подсветки, поэтому при малейшем расхождении отдаём
    ``None``: клиент тогда найдёт фрагмент поиском по тексту.
    """
    if start is None or end is None:
        return None, None
    if start < 0 or end < start:
        return None, None
    if end - start != utf16_length(snippet):
        return None, None
    return start, end
