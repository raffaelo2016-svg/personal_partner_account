import type { ReactNode } from 'react';
import { FileText, Quote, X } from 'lucide-react';
import { decodeChatText } from '../utils/chatText';
import type { QuoteView, SelectedQuote } from '../utils/quote';

/** Подсветка акцента под стиль экрана: чат партнёра, админка, задача. */
export type QuoteAccent = 'blue' | 'slate' | 'pink';

const ACCENT_CLASSES: Record<QuoteAccent, { border: string; panel: string; icon: string; author: string }> = {
  blue: {
    border: 'border-blue-100',
    panel: 'bg-blue-50',
    icon: 'text-blue-600',
    author: 'text-blue-700',
  },
  slate: {
    border: 'border-slate-200',
    panel: 'bg-slate-50',
    icon: 'text-slate-600',
    author: 'text-slate-700',
  },
  pink: {
    border: 'border-pink-100',
    panel: 'bg-pink-50/60',
    icon: 'text-pink-600',
    author: 'text-pink-700',
  },
};

interface ChatQuoteBlockProps {
  quote: QuoteView;
  /** true — цитата внутри своего сообщения (тёмный пузырь). */
  own?: boolean;
  onNavigate?: (quote: QuoteView) => void;
  /** Чем рисовать текст фрагмента. По умолчанию снимаем HTML-экранирование. */
  renderSnippet?: (snippet: string) => ReactNode;
}

/**
 * Цитата над текстом сообщения: кто, что и (если был файл) какой файл.
 *
 * Клик ведёт к исходному сообщению. Удалённый оригинал остаётся читаемым,
 * но некликабельным.
 */
export function ChatQuoteBlock({ quote, own = false, onNavigate, renderSnippet }: ChatQuoteBlockProps) {
  const clickable = Boolean(quote.messageId) && !quote.deleted;
  const snippetText = quote.snippet ? (renderSnippet ? renderSnippet(quote.snippet) : decodeChatText(quote.snippet)) : null;

  const frame = own
    ? 'border-white/60 bg-white/10 text-white/80 hover:bg-white/20'
    : 'border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100';
  const author = own ? 'text-white' : 'text-gray-700';
  const muted = own ? 'text-white/70' : 'text-gray-500';

  return (
    <div
      data-chat-quote=""
      className={`mb-2 w-full rounded-lg border-l-2 py-1.5 pl-2.5 pr-2 text-left ${frame} ${
        clickable ? 'cursor-pointer' : 'cursor-default'
      }`}
      onClick={
        clickable && onNavigate
          ? (event) => {
              event.stopPropagation();
              onNavigate(quote);
            }
          : undefined
      }
      onKeyDown={
        clickable && onNavigate
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                onNavigate(quote);
              }
            }
          : undefined
      }
      role={clickable && onNavigate ? 'button' : undefined}
      tabIndex={clickable && onNavigate ? 0 : undefined}
      title={quote.deleted ? 'Исходное сообщение удалено' : 'Перейти к исходному сообщению'}
    >
      <span className={`flex items-center gap-1 text-[11px] font-semibold ${author}`}>
        <Quote className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
        <span className="truncate">{quote.authorName || 'Сообщение'}</span>
      </span>

      {quote.attachmentFilename ? (
        <span className={`mt-0.5 flex items-center gap-1 text-xs ${own ? 'text-white' : 'text-gray-700'}`}>
          <FileText className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
          <span className="truncate">{quote.attachmentFilename}</span>
        </span>
      ) : null}

      {snippetText ? (
        <span translate="no" className={`mt-0.5 line-clamp-3 whitespace-pre-line break-words text-xs ${muted}`}>
          {snippetText}
        </span>
      ) : null}

      {quote.deleted ? <span className={`mt-0.5 block text-[11px] italic ${muted}`}>сообщение удалено</span> : null}
    </div>
  );
}

interface QuoteComposerBarProps {
  quote: QuoteView;
  onClear: () => void;
  accent?: QuoteAccent;
}

/** Плашка над полем ввода: видно, на что отвечаем, и можно передумать. */
export function QuoteComposerBar({ quote, onClear, accent = 'blue' }: QuoteComposerBarProps) {
  const colors = ACCENT_CLASSES[accent];

  return (
    <div className={`mb-3 flex items-start justify-between gap-3 rounded-lg border px-3 py-2 ${colors.border} ${colors.panel}`}>
      <div className="flex min-w-0 items-start gap-2">
        <Quote className={`mt-0.5 h-4 w-4 flex-shrink-0 ${colors.icon}`} aria-hidden="true" />
        <div className="min-w-0">
          <p className={`truncate text-xs font-semibold ${colors.author}`}>{quote.authorName || 'Сообщение'}</p>
          {quote.attachmentFilename ? (
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-gray-700">
              <FileText className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{quote.attachmentFilename}</span>
            </p>
          ) : null}
          {quote.snippet ? (
            <p translate="no" className="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-xs text-gray-600">
              {decodeChatText(quote.snippet)}
            </p>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        onClick={onClear}
        className="rounded-md p-1 text-gray-500 hover:bg-white hover:text-gray-700"
        aria-label="Убрать цитату"
        title="Убрать цитату"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

interface QuoteActionButtonProps {
  selection: SelectedQuote;
  onQuote: () => void;
}

/** Всплывающая кнопка рядом с выделением. */
export function QuoteActionButton({ selection, onQuote }: QuoteActionButtonProps) {
  const left = Math.min(Math.max(selection.x, 84), window.innerWidth - 84);
  // Над выделением, а если места нет — под ним. Держим кнопку в пределах экрана:
  // выделение может оказаться у самой кромки прокрученного чата.
  const candidate = selection.y - 44 >= 8 ? selection.y - 44 : selection.y + 26;
  const top = Math.min(Math.max(candidate, 8), window.innerHeight - 44);

  return (
    <div className="pointer-events-none fixed inset-0 z-50">
      <button
        type="button"
        // Не даём браузеру снять выделение до обработки клика.
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => event.preventDefault()}
        onClick={onQuote}
        style={{ left, top }}
        className="pointer-events-auto absolute flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-gray-900 px-3 py-1.5 text-xs font-medium text-white shadow-lg transition-colors hover:bg-gray-800"
      >
        <Quote className="h-3.5 w-3.5" aria-hidden="true" />
        Цитировать
      </button>
    </div>
  );
}
