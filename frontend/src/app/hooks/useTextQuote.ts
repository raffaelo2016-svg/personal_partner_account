import { useCallback, useEffect, useState } from 'react';
import { decodeChatText } from '../utils/chatText';
import type { QuoteView, SelectedQuote } from '../utils/quote';

const MESSAGE_SELECTOR = '[data-chat-message]';
const TEXT_SELECTOR = '[data-chat-message-text]';
/** Сколько символов выделения уходит в цитату. */
const MAX_SNIPPET_LENGTH = 1000;

function closestTextElement(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return element?.closest<HTMLElement>(TEXT_SELECTOR) ?? null;
}

/**
 * Выделение текста внутри одного сообщения → черновик цитаты и позиция кнопки.
 *
 * Смещения считаем так же, как их потом читает подсветка: по длине текста
 * в UTF-16 с учётом подписей к эмодзи-картинкам. Иначе после эмодзи
 * подсветка уезжала бы на пару символов.
 */
function readSelection(): SelectedQuote | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

  const range = selection.getRangeAt(0);
  const startText = closestTextElement(range.startContainer);
  const endText = closestTextElement(range.endContainer);
  // Цитируем только внутри одного сообщения: ссылка на «кусок через весь чат»
  // всё равно не имеет смысла.
  if (!startText || startText !== endText) return null;

  const messageElement = startText.closest<HTMLElement>(MESSAGE_SELECTOR);
  const messageId = messageElement?.dataset.chatMessage;
  if (!messageElement || !messageId) return null;

  const before = document.createRange();
  before.selectNodeContents(startText);
  before.setEnd(range.startContainer, range.startOffset);
  const rawStart = before.toString().length;

  const raw = range.toString();
  const snippet = raw.trim();
  if (!snippet) return null;

  const leading = raw.length - raw.trimStart().length;
  const start = rawStart + leading;
  const length = Math.min(snippet.length, MAX_SNIPPET_LENGTH);
  const rect = range.getBoundingClientRect();

  return {
    messageId,
    authorName: messageElement.dataset.chatMessageAuthor ?? null,
    snippet: snippet.slice(0, MAX_SNIPPET_LENGTH),
    selectionStart: start,
    selectionEnd: start + length,
    attachmentFilename: null,
    deleted: false,
    x: rect.left + rect.width / 2,
    y: rect.top,
  };
}

/**
 * Следит за выделением текста в чате.
 *
 * Возвращает текущее выделение и функцию сброса. Пока `active` выключен
 * (нет открытой комнаты), слушателей нет.
 */
export function useTextQuote(active: boolean) {
  const [selection, setSelection] = useState<SelectedQuote | null>(null);

  const clear = useCallback(() => setSelection(null), []);

  useEffect(() => {
    if (!active) {
      setSelection(null);
      return;
    }

    let timer: number | undefined;
    const readSoon = () => {
      window.clearTimeout(timer);
      // Даём браузеру закончить выделение (особенно при протяжке мышью).
      timer = window.setTimeout(() => setSelection(readSelection()), 10);
    };
    // Клик по самой кнопке «Цитировать» на миг схлопывает выделение. Гасим
    // кнопку не сразу, а с паузой: иначе она исчезает из-под курсора.
    const readAfterCollapse = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSelection(readSelection()), 250);
    };
    const forget = () => {
      window.clearTimeout(timer);
      setSelection(null);
    };
    const onSelectionChange = () => {
      const current = window.getSelection();
      if (!current || current.isCollapsed) readAfterCollapse();
      else readSoon();
    };

    document.addEventListener('mouseup', readSoon);
    document.addEventListener('keyup', readSoon);
    document.addEventListener('selectionchange', onSelectionChange);
    // Кнопка привязана к координатам вьюпорта: при прокрутке убираем её.
    window.addEventListener('scroll', forget, true);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mouseup', readSoon);
      document.removeEventListener('keyup', readSoon);
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('scroll', forget, true);
    };
  }, [active]);

  return { selection, clear };
}

/** Текст цитаты для поиска фрагмента, если смещения не подошли. */
export function quoteSearchText(quote: Pick<QuoteView, 'snippet'>): string | null {
  if (!quote.snippet) return null;
  return decodeChatText(quote.snippet);
}
