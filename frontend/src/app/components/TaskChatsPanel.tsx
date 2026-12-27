import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowUpRight, Loader2, MessageSquare, Send } from 'lucide-react';
import Avatar from './Avatar';
import { fetchTaskChats, fetchTaskMessages, sendTaskMessage, type TaskChatData } from '../api/tasks';
import { formatDateShort, formatDateTime, formatTime } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';

/** Время последнего сообщения: сегодня — часы, раньше — дата. */
function chatStamp(iso: string, tz: string): string {
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const date = new Date(withTz);
  if (Number.isNaN(date.getTime())) return '';
  const day = (value: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
  return day(date) === day(new Date()) ? formatTime(iso, tz) : formatDateShort(iso, tz);
}

function ownerLabel(chat: TaskChatData): string {
  return chat.partner_name?.trim() || chat.client_name?.trim() || 'Партнёр';
}

interface TaskChatListProps {
  search: string;
  activeTaskId: string | null;
  onSelect: (chat: TaskChatData) => void;
}

/** Левая колонка вкладки «Чаты задач»: задачи, где уже есть переписка. */
export function TaskChatList({ search, activeTaskId, onSelect }: TaskChatListProps) {
  const tz = useTimezone();
  const { data: chats, isLoading, isError } = useQuery({
    queryKey: ['adminTaskChats', search],
    queryFn: () => fetchTaskChats(search || undefined),
    refetchInterval: 30_000,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="px-6 py-12 text-center text-gray-500">
        <AlertCircle className="mx-auto mb-2 h-8 w-8 text-gray-300" />
        <p className="text-sm">Не удалось загрузить чаты задач</p>
        <p className="mt-1 text-xs text-gray-400">Обновите страницу или попробуйте позже</p>
      </div>
    );
  }

  if (!chats || chats.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-gray-400">
        <MessageSquare className="mx-auto mb-2 h-10 w-10" />
        {search ? (
          <p>Ничего не найдено</p>
        ) : (
          <>
            <p>Пока нет обсуждений по задачам</p>
            <p className="mt-1 text-xs">Чат появится, когда в задаче напишут первое сообщение</p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      {chats.map((chat) => (
        <button
          key={chat.task_id}
          type="button"
          translate="no"
          onClick={() => onSelect(chat)}
          className={`flex w-full items-center gap-3 border-b border-gray-100 p-4 text-left transition-colors ${
            activeTaskId === chat.task_id ? 'bg-blue-50' : 'hover:bg-gray-50'
          }`}
        >
          <Avatar name={chat.partner_name ?? chat.client_name} fallbackText="П" size="md" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-medium text-gray-900">{chat.title}</p>
              <span className="shrink-0 text-xs text-gray-400">{chatStamp(chat.last_message_at, tz)}</span>
            </div>
            <p className="truncate text-sm text-gray-500">
              {chat.last_message_is_mine ? 'Вы: ' : ''}
              {chat.last_message}
            </p>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <p className="truncate text-xs text-gray-400">{ownerLabel(chat)}</p>
              {chat.unread_count > 0 && (
                <span className="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-xs text-white">
                  {chat.unread_count}
                </span>
              )}
            </div>
          </div>
        </button>
      ))}
    </>
  );
}

/** Правая колонка: переписка по выбранной задаче. */
export function TaskChatThread({ chat }: { chat: TaskChatData | null }) {
  const tz = useTimezone();
  const queryClient = useQueryClient();
  const taskId = chat?.task_id;
  const [draft, setDraft] = useState('');
  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isInitialLoad = useRef(true);
  /** Какую задачу уже открыли: по факту открытия сервер снимает непрочитанные. */
  const readTaskRef = useRef<string | null>(null);

  const { data: messages, isLoading } = useQuery({
    queryKey: ['taskMessages', taskId],
    queryFn: () => fetchTaskMessages(taskId!),
    enabled: !!taskId,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const sendMutation = useMutation({
    mutationFn: (text: string) => sendTaskMessage(taskId!, text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['taskMessages', taskId] });
      queryClient.invalidateQueries({ queryKey: ['adminTaskChats'] });
      setDraft('');
    },
  });

  const items = useMemo(() => messages ?? [], [messages]);

  useEffect(() => {
    if (taskId) isInitialLoad.current = true;
  }, [taskId]);

  useEffect(() => {
    if (isInitialLoad.current && items.length > 0) {
      endRef.current?.scrollIntoView?.({ block: 'end' });
      isInitialLoad.current = false;
    }
  }, [items]);

  // Открытие переписки отмечает сообщения прочитанными на сервере — сразу
  // убираем счётчик из списка, не дожидаясь минутного обновления.
  useEffect(() => {
    if (!taskId || isLoading || readTaskRef.current === taskId) return;
    readTaskRef.current = taskId;
    queryClient.invalidateQueries({ queryKey: ['adminTaskChats'] });
    queryClient.invalidateQueries({ queryKey: ['adminUnreadCount'] });
  }, [taskId, isLoading, queryClient]);

  useEffect(() => {
    if (chat) textInputRef.current?.focus();
  }, [chat]);

  const handleSend = useCallback(() => {
    const clean = draft.trim();
    if (!clean || sendMutation.isPending) return;
    sendMutation.mutate(clean);
  }, [draft, sendMutation]);

  if (!chat) {
    return (
      <div className="flex flex-1 items-center justify-center text-gray-400">
        <div className="text-center">
          <MessageSquare className="mx-auto mb-4 h-16 w-16" />
          <p className="text-xl font-medium">Выберите чат задачи</p>
          <p className="mt-1 text-sm">Покажем переписку по задаче без перехода в карточку</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-3 border-b border-gray-200 bg-white p-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-pink-50">
          <MessageSquare className="h-5 w-5 text-pink-600" />
        </div>
        <div translate="no" className="min-w-0">
          <h3 className="truncate font-semibold text-gray-900">{chat.title}</h3>
          <p className="truncate text-sm text-gray-500">Обсуждение задачи · {ownerLabel(chat)}</p>
        </div>
        <Link
          to={`/admin/tasks/${chat.task_id}`}
          className="ml-auto inline-flex shrink-0 items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
        >
          <ArrowUpRight className="h-4 w-4" />
          Открыть задачу
        </Link>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-6">
        {isLoading && (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        )}
        {!isLoading && items.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center text-gray-400">
            <MessageSquare className="mb-3 h-10 w-10" />
            <p className="text-sm font-medium text-gray-600">Сообщений пока нет</p>
            <p className="mt-1 text-xs">Напишите первое сообщение — партнёр получит его в задаче</p>
          </div>
        )}
        {items.map((message) => (
          <div key={message.id} className={`flex ${message.is_mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`flex max-w-[85%] flex-col gap-1 ${message.is_mine ? 'items-end' : 'items-start'}`}>
              <div className="flex items-baseline gap-2 px-1">
                <span className="text-xs font-semibold text-gray-700">{message.author_name}</span>
                <span className="text-[10px] text-gray-400">{formatDateTime(message.created_at, tz)}</span>
              </div>
              <div
                translate="no"
                className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  message.is_mine ? 'rounded-br-md bg-slate-700 text-white' : 'rounded-bl-md bg-white text-gray-800 ring-1 ring-gray-200'
                }`}
              >
                {message.text}
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="border-t border-gray-200 bg-white p-4">
        <div className="flex items-end gap-2">
          <textarea
            ref={textInputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                handleSend();
              }
            }}
            rows={1}
            placeholder="Написать сообщение…"
            aria-label="Сообщение в задачу"
            className="max-h-28 min-h-[42px] flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2.5 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={!draft.trim() || sendMutation.isPending}
            title="Отправить"
            aria-label="Отправить сообщение"
            className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg bg-slate-700 text-white transition-colors hover:bg-slate-800 disabled:opacity-40"
          >
            {sendMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
        {sendMutation.isError && (
          <p className="mt-2 text-xs text-red-600">Не удалось отправить сообщение. Попробуйте ещё раз.</p>
        )}
        <p className="mt-2 text-[10px] text-gray-400">
          Сообщение уходит партнёру в обсуждение задачи и в чат задачи Битрикс24.
        </p>
      </div>
    </>
  );
}
