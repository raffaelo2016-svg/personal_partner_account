/**
 * Цитата: ответ на фрагмент сообщения или на файл.
 *
 * Одна форма данных на все чаты кабинета (партнёр, администратор, задача).
 * В Битрикс24 цитата не уходит — это чисто кабинетная механика.
 */

/** Цитата в том виде, в каком её рисуют компоненты. */
export interface QuoteView {
  /** Исходное сообщение. `null`, если его уже нет. */
  messageId: string | null;
  authorName: string | null;
  snippet: string | null;
  /** Границы фрагмента в тексте оригинала — для подсветки. */
  selectionStart: number | null;
  selectionEnd: number | null;
  attachmentFilename?: string | null;
  /** Оригинал удалён: цитата читается, но перейти некуда. */
  deleted: boolean;
}

/** Выделение в интерфейсе: та же цитата плюс место для кнопки. */
export interface SelectedQuote extends QuoteView {
  x: number;
  y: number;
}

/** Тело запроса для сервера. */
export interface QuotePayload {
  message_id: string;
  snippet: string;
  selection_start: number | null;
  selection_end: number | null;
}

export function toQuotePayload(quote: QuoteView | null): QuotePayload | undefined {
  if (!quote?.messageId) return undefined;
  return {
    message_id: quote.messageId,
    snippet: quote.snippet ?? '',
    selection_start: quote.selectionStart,
    selection_end: quote.selectionEnd,
  };
}

/** Ответ API (чат и обсуждение задачи) → форма для компонентов. */
export function quoteFromReply(
  reply:
    | {
        message_id?: string | null;
        author_name?: string | null;
        snippet?: string | null;
        selection_start?: number | null;
        selection_end?: number | null;
        attachment_filename?: string | null;
        deleted?: boolean;
      }
    | null
    | undefined,
): QuoteView | null {
  if (!reply) return null;
  return {
    messageId: reply.message_id ?? null,
    authorName: reply.author_name ?? null,
    snippet: reply.snippet ?? null,
    selectionStart: reply.selection_start ?? null,
    selectionEnd: reply.selection_end ?? null,
    attachmentFilename: reply.attachment_filename ?? null,
    deleted: Boolean(reply.deleted),
  };
}
