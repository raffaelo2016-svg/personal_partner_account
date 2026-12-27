import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, ListFilter, AlertCircle, ArrowUpRight, Loader2, MessageSquare, Send } from 'lucide-react';
import Avatar from './Avatar';
import {
  fetchTaskChats, fetchTaskMessages, markAllTaskChatsRead, sendTaskMessage, TASK_CHAT_PAGE_SIZE, type TaskChatData,
} from '../api/tasks';
import ConfirmDialog from './ui/ConfirmDialog';
import { useAuthStore } from '../store/authStore';
import { useCounts } from '../inbox/Navigation';
import ChatStamp from './ChatStamp';
import { useTimezone } from '@/app/contexts/TimezoneContext';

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
  const userId = useAuthStore(s => s.user?.id);
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const counts = useCounts();
  const more = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const {
    data, isLoading, isError, isFetching, isFetchNextPageError, hasNextPage, fetchNextPage, refetch,
  } = useInfiniteQuery({
    queryKey: ['adminTaskChats', userId, search, unreadOnly],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchTaskChats(search || undefined, unreadOnly, pageParam),
    getNextPageParam: (last, _pages, offset) =>
      last.length === TASK_CHAT_PAGE_SIZE ? offset + last.length : undefined,
    refetchInterval: 30_000,
    gcTime: 0,
  });
  // A new incoming message can move a row across the page boundary.
  const chats = useMemo(() => Array.from(new Map(
    data?.pages.flat().map(chat => [chat.task_id, chat]),
  ).values()), [data]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [search, unreadOnly]);
  useEffect(() => {
    if (!more.current || !hasNextPage || isFetching || isError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    }, { root: list.current, rootMargin: '0px 0px 240px' });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetching, isError]);

  const readAll = useMutation({
    mutationFn: markAllTaskChatsRead,
    retry: false,
    onSuccess: async () => {
      await Promise.all(['adminTaskChats', 'adminUnreadCount', 'tasks'].map(key =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ));
    },
  });
  const hasUnread = Boolean(counts.data?.tasks) || chats.some(chat => chat.unread_count > 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="ci-filters mx-4 !mt-0 mb-2 flex-wrap justify-between">
        <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(value => !value)}>
          <ListFilter size={15} /> Только непрочитанные
        </button>
        <button type="button" disabled={!hasUnread || readAll.isPending}
          className="disabled:opacity-50" onClick={() => setConfirm(true)}>
          <CheckCheck size={15} /> {readAll.isPending ? 'Отмечаем…' : 'Прочитать всё'}
        </button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm}
        title="Отметить все сообщения в задачах прочитанными?"
        description="Это затронет все ваши чаты задач, включая скрытые поиском и ещё не загруженные. У других сотрудников отметки не изменятся."
        confirmText="Отметить прочитанными" onConfirm={() => readAll.mutate()} />
      {readAll.isError && <p role="alert" className="px-4 py-2 text-sm text-red-600">
        Не удалось отметить сообщения. Повторите попытку.
      </p>}
      <div className="ci-list" ref={list}>
        {isLoading && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-gray-400" />}
        {isError && !isFetchNextPageError && (
          <div role="alert" className="px-6 py-8 text-center text-gray-500">
            <AlertCircle className="mx-auto mb-2 h-8 w-8 text-gray-300" />
            <p>Не удалось загрузить чаты задач</p>
            <button type="button" className="ci-older mt-2" onClick={() => void refetch()}>Повторить</button>
          </div>
        )}
        {!isLoading && !isError && chats.length === 0 && (
          <div className="px-6 py-12 text-center text-gray-400">
            <MessageSquare className="mx-auto mb-2 h-10 w-10" />
            <p>{search ? 'Ничего не найдено' : unreadOnly ? 'Нет непрочитанных сообщений' : 'Пока нет обсуждений по задачам'}</p>
            {!search && !unreadOnly && <p className="mt-1 text-xs">Чат появится, когда в задаче напишут первое сообщение</p>}
          </div>
        )}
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
                <p className={chat.unread_count ? "truncate font-bold text-blue-800" : "truncate font-medium text-gray-900"}>{chat.title}</p>
                <span className="shrink-0 text-xs text-gray-400"><ChatStamp iso={chat.last_message_at} zone={tz} compact /></span>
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
        {hasNextPage && (
          <button type="button" className="w-full py-4 text-sm text-blue-700" ref={more}
            disabled={isFetching} onClick={() => void fetchNextPage()}>
            {isFetchNextPageError ? 'Повторить загрузку' : isFetching ? 'Загружаем…' : 'Показать ещё'}
          </button>
        )}
      </div>
    </div>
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

  const lastReceipt = useRef<string | null>(null);
  const { data: messages, isLoading, isSuccess, isFetching } = useQuery({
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
    if (!taskId) {
      lastReceipt.current = null;
      return;
    }
    if (!isSuccess || isFetching) return;
    const receipt = taskId + ':' + (items[items.length - 1]?.id ?? '');
    if (lastReceipt.current === receipt) return;
    lastReceipt.current = receipt;
    queryClient.invalidateQueries({ queryKey: ['adminTaskChats'] });
    queryClient.invalidateQueries({ queryKey: ['adminUnreadCount'] });
  }, [taskId, isSuccess, isFetching, items, queryClient]);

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
              <div className="flex flex-wrap items-baseline gap-x-2 px-1">
                <span className="text-xs font-semibold text-gray-700">{message.author_name}</span>
                <span className="text-xs text-gray-500"><ChatStamp iso={message.created_at} zone={tz} /></span>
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
