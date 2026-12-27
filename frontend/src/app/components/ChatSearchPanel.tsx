import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, FileText, Loader2, Search, SearchX, X } from 'lucide-react';

import {
  searchAdminChatMessages,
  searchChatMessages,
  type ChatMessageData,
} from '../api/chat';
import { decodeChatText } from '../utils/chatText';
import {
  CHAT_SEARCH_MIN_LENGTH,
  CHAT_SEARCH_PAGE_SIZE,
  groupSearchResults,
  splitByMatches,
} from '../utils/chatSearch';
import ChatStamp from './ChatStamp';
import { formatTime } from '@/app/utils/formatDate';
import Avatar from './Avatar';

export type ChatSearchScope = 'partner' | 'admin';

export interface ChatSearchPanelProps {
  roomId: string;
  scope: ChatSearchScope;
  timezone: string;
  onClose: () => void;
  /** Переход к найденному сообщению: страница прокрутит чат и подсветит слово. */
  onJump: (message: ChatMessageData, query: string) => void;
  className?: string;
}

const DEBOUNCE_MS = 250;

function senderLabel(message: ChatMessageData, scope: ChatSearchScope): string {
  const name = message.sender_name?.trim();
  if (name) return name;
  if (scope === 'admin') return message.sender_type === 'admin' ? 'Сотрудник' : 'Партнёр';
  return message.sender_type === 'user' ? 'Вы' : 'Сотрудник';
}

/**
 * Поиск по открытой переписке: текст сообщений и названия файлов.
 *
 * Результаты приходят с сервера страницей, поэтому поиск видит всю историю
 * комнаты, а не только те сообщения, что уже докручены в ленте.
 */
export default function ChatSearchPanel({
  roomId,
  scope,
  timezone,
  onClose,
  onJump,
  className = '',
}: ChatSearchPanelProps) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debounced, roomId]);

  const ready = debounced.length >= CHAT_SEARCH_MIN_LENGTH;
  const { data, isPending, isFetching, isError } = useQuery({
    queryKey: ['chatSearch', scope, roomId, debounced],
    queryFn: () =>
      scope === 'admin'
        ? searchAdminChatMessages(roomId, debounced, { limit: CHAT_SEARCH_PAGE_SIZE })
        : searchChatMessages(roomId, debounced, { limit: CHAT_SEARCH_PAGE_SIZE }),
    enabled: ready,
    staleTime: 10_000,
    retry: false,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;
  const groups = useMemo(() => groupSearchResults(items, timezone), [items, timezone]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-search-index="${safeIndex}"]`);
    // В jsdom scrollIntoView нет — в тестах просто пропускаем прокрутку.
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [safeIndex, items]);

  const jumpTo = (index: number) => {
    const message = items[index];
    if (!message) return;
    setActiveIndex(index);
    onJump(message, debounced);
  };

  const move = (delta: number) => {
    if (items.length === 0) return;
    setActiveIndex((current) => (current + delta + items.length) % items.length);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (items.length === 0) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      jumpTo(safeIndex);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    }
  };

  const renderMatches = (text: string) =>
    splitByMatches(text, debounced).map((part, index) =>
      part.match ? (
        <mark key={index} className="bg-amber-200 font-medium text-inherit">
          {part.text}
        </mark>
      ) : (
        <span key={index}>{part.text}</span>
      ),
    );

  let status: string;
  if (!ready) status = 'Введите минимум 2 символа';
  else if (isPending || (isFetching && !data)) status = 'Ищем…';
  else if (isError) status = 'Не удалось выполнить поиск';
  else if (total === 0) status = '';
  else status = `Найдено ${total}`;

  return (
    <aside
      className={`flex w-80 shrink-0 flex-col border-l border-gray-200 bg-white ${className}`}
      aria-label="Поиск по переписке"
    >
      <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            translate="no"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Поиск по чату"
            aria-label="Текст для поиска по чату"
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-8 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Очистить поиск"
              title="Очистить"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть поиск"
          title="Закрыть поиск"
          className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex min-h-[32px] items-center gap-2 px-4 py-2 text-xs text-gray-500">
        {status ? <span role="status">{status}</span> : null}
        {items.length > 1 ? (
          <span className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => move(-1)}
              aria-label="Предыдущее совпадение"
              title="Предыдущее совпадение"
              className="rounded p-0.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <span className="min-w-[42px] text-center text-gray-400">
              {safeIndex + 1} из {items.length}
            </span>
            <button
              type="button"
              onClick={() => move(1)}
              aria-label="Следующее совпадение"
              title="Следующее совпадение"
              className="rounded p-0.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </span>
        ) : null}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {ready && isPending ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
          </div>
        ) : null}

        {ready && !isPending && isError ? (
          <div className="px-4 py-6 text-center text-sm text-gray-500">
            Поиск не сработал. Проверьте связь и попробуйте ещё раз.
          </div>
        ) : null}

        {ready && !isPending && !isError && total === 0 ? (
          <div className="px-5 py-8 text-center">
            <SearchX className="mx-auto h-8 w-8 text-gray-300" />
            <p className="mt-3 text-sm font-medium text-gray-700">Ничего не найдено</p>
            <p className="mt-1 text-xs leading-relaxed text-gray-500">
              В этом чате нет сообщений и файлов с таким текстом
            </p>
          </div>
        ) : null}

        {items.length > 0
          ? groups.map((group) => (
              <div key={group.key}>
                <div className="flex justify-center py-2">
                  <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[11px] text-gray-500">
                    {group.label}
                  </span>
                </div>
                {group.items.map((message) => {
                  const index = items.indexOf(message);
                  const isActive = index === safeIndex;
                  const filename = message.attachment_filename ?? '';
                  const lowerQuery = debounced.toLowerCase();
                  const filenameMatches = Boolean(filename) && filename.toLowerCase().includes(lowerQuery);
                  const text = message.text ? decodeChatText(message.text) : '';
                  return (
                    <button
                      key={message.id}
                      type="button"
                      data-search-index={index}
                      onClick={() => jumpTo(index)}
                      aria-current={isActive ? 'true' : undefined}
                      className={`relative block w-full px-4 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-blue-50' : 'hover:bg-gray-50'
                      }`}
                    >
                      {isActive ? (
                        <span className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-blue-600" aria-hidden />
                      ) : null}
                      <span className="flex items-center gap-2">
                        <Avatar
                          src={message.sender_avatar_url}
                          name={message.sender_name}
                          fallbackText={senderLabel(message, scope)}
                          size="xs"
                        />
                        <span className="truncate text-xs text-gray-500">{senderLabel(message, scope)}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-gray-400">
                          {scope === 'admin' ? <ChatStamp iso={message.created_at} zone={timezone} /> : formatTime(message.created_at, timezone)}
                        </span>
                      </span>
                      {text ? (
                        <span className="mt-1 line-clamp-2 block text-[13px] leading-[19px] text-gray-900">
                          {renderMatches(text)}
                        </span>
                      ) : null}
                      {filename && (filenameMatches || !text) ? (
                        <span className="mt-1 flex items-center gap-1.5 text-[12px] text-gray-600">
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {filenameMatches ? renderMatches(filename) : filename}
                          </span>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          : null}

        {total > items.length ? (
          <p className="px-4 pt-2 text-[11px] text-gray-400">
            Показаны первые {items.length} из {total}. Уточните запрос.
          </p>
        ) : null}
      </div>

      <p className="border-t border-gray-100 px-4 py-2.5 text-[11px] leading-snug text-gray-400">
        Ищем по тексту сообщений и по названиям файлов
      </p>
    </aside>
  );
}
