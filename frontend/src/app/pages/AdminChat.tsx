import { useRooms, chats } from '../team/core';
import { renderChatText } from '@/app/utils/chatText';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Send, Search, Loader2, WifiOff, MessageSquare, Paperclip, FileText, Inbox, X, History, Trash2, Quote } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchAdminChatRooms,
  fetchAdminChatMessages,
  fetchAdminChatMessageEvents,
  sendAdminChatAttachment,
  sendAdminChatMessage,
  deleteAdminChatMessage,
  ChatMessageData,
} from '../api/chat';
import { useWsChat } from '../hooks/useWsChat';
import { useToggleChatReaction } from '../hooks/useChatReactions';
import { applyReactionToggle } from '../utils/reactions';
import ReactionBar from '../components/ReactionBar';
import { useEmojiMap } from '../hooks/useEmoji';
import EmojiPicker from '../components/EmojiPicker';
import { insertAtCursor } from '../utils/emoji';
import MessageStatus from '../components/ui/MessageStatus';
import { ChatQuoteBlock, QuoteActionButton, QuoteComposerBar } from '../components/ChatQuote';
import { DownloadChatAttachmentButton } from '../components/DownloadChatAttachmentButton';
import { useTextQuote } from '../hooks/useTextQuote';
import { quoteFromReply, toQuotePayload, type QuotePayload, type QuoteView } from '../utils/quote';
import { decodeChatText } from '../utils/chatText';
import { revealQuotedMessage } from '../utils/quoteNavigation';
import { revealSearchMatch } from '../utils/chatSearchNavigation';
import { CHAT_SEARCH_JUMP_MAX_PAGES } from '../utils/chatSearch';
import ChatSearchPanel from '../components/ChatSearchPanel';
import ChatTextInput from '../components/ChatTextInput';
import { TaskChatList, TaskChatThread } from '../components/TaskChatsPanel';
import type { TaskChatData } from '../api/tasks';
import Avatar from '../components/Avatar';
import { formatTime } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import { useAuthStore } from '../store/authStore';
import { ALLOWED_FILE_EXTENSIONS, formatFileSize, FILE_SIZE_LIMITS_LABEL, partitionFiles } from '../utils/files';

const PAGE_SIZE = 20;

export default function AdminChat() {
  const teamRooms = useRooms();
  const teamUnread = teamRooms.data?.reduce((sum, r) => sum + r.unread, 0) ?? 0;
  const tz = useTimezone();
  const currentUser = useAuthStore((s) => s.user);
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const emojiByCode = useEmojiMap();
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  /** Черновик ответа на фрагмент: висит над полем ввода. */
  const [quote, setQuote] = useState<QuoteView | null>(null);
  /** Цитата, к которой надо прокрутить чат. */
  const [pendingQuote, setPendingQuote] = useState<QuoteView | null>(null);
  const quoteAttemptsRef = useRef(0);
  /** Панель поиска по переписке открыта справа от ленты. */
  const [searchOpen, setSearchOpen] = useState(false);
  /** Сообщение из результатов поиска, к которому надо перейти. */
  const [pendingSearchHit, setPendingSearchHit] = useState<{ messageId: string; term: string } | null>(null);
  const searchJumpAttemptsRef = useRef(0);
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showJournal, setShowJournal] = useState(false);
  const [roomType, setRoomType] = useState<'admin' | 'tech_support' | 'tasks'>('admin');
  const isTaskChats = roomType === 'tasks';
  const [activeTaskChat, setActiveTaskChat] = useState<TaskChatData | null>(null);
  // Техподдержка доступна только суперадмину: обычный админ не должен
  // остаться на этой вкладке после смены роли или восстановления сессии.
  useEffect(() => {
    if (!isSuperAdmin && roomType === 'tech_support') {
      setRoomType('admin');
      setActiveRoomId(null);
      setShowJournal(false);
    }
  }, [isSuperAdmin, roomType]);
  // Уходя из «Чатов задач», не держим выбранную задачу: при возврате
  // вкладка должна открываться без «залипшего» чата.
  useEffect(() => {
    if (!isTaskChats) setActiveTaskChat(null);
  }, [isTaskChats]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollContainerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const isInitialLoad = useRef(true);
  /** Комнату уже открыли: сервер снял непрочитанные — обновим счётчик в списке. */
  const readRoomRef = useRef<string | null>(null);
  /** Ключ навигации, для которого уже применён deep link `?room=`. */
  const deepLinkNavigationRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const requestedRoomId = searchParams.get('room');

  const { wsMessages, wsConnected, typingUsers, sendTyping, clearWsMessages, applyReactionUpdate } = useWsChat(activeRoomId, {
    roomsQueryKey: ['adminChatRooms'],
    unreadQueryKey: ['adminUnreadCount'],
    messagesQueryPrefix: 'adminChatMessages',
    readerRole: 'admin',
    ownSenderType: 'admin',
  });
  const { selection, clear: clearSelection } = useTextQuote(Boolean(activeRoomId));

  const reactionMutation = useToggleChatReaction(applyReactionUpdate, 'adminChatMessages');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchText), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const { data: rooms, isLoading: roomsLoading } = useQuery({
    queryKey: ['adminChatRooms', roomType, debouncedSearch],
    queryFn: () => fetchAdminChatRooms(debouncedSearch || undefined, roomType === 'tasks' ? 'admin' : roomType),
    enabled: !isTaskChats,
  });

  const {
    data: messagesData,
    isLoading: messagesLoading,
    isFetching: messagesFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['adminChatMessages', activeRoomId],
    queryFn: ({ pageParam }) => fetchAdminChatMessages(activeRoomId!, { limit: PAGE_SIZE, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.length < PAGE_SIZE ? undefined : lastPage[0]?.id),
    enabled: !!activeRoomId && !isTaskChats,
    refetchInterval: 15_000,
  });

  const cachedMessages = useMemo(() => (messagesData?.pages ?? []).flat(), [messagesData]);

  const { data: messageEvents = [], isLoading: eventsLoading } = useQuery({
    queryKey: ['adminChatMessageEvents', activeRoomId],
    queryFn: () => fetchAdminChatMessageEvents(activeRoomId!),
    enabled: !!activeRoomId && showJournal && roomType === 'admin',
    refetchInterval: showJournal && roomType === 'admin' ? 15_000 : false,
  });

  const sendMutation = useMutation({
    mutationFn: ({
      roomId,
      text,
      file,
      reply,
    }: {
      roomId: string;
      text: string;
      file?: File | null;
      reply?: QuotePayload;
    }) =>
      file ? sendAdminChatAttachment(roomId, text, file, reply) : sendAdminChatMessage(roomId, text, reply),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminChatMessages', activeRoomId] });
      queryClient.invalidateQueries({ queryKey: ['adminChatRooms'] });
      queryClient.invalidateQueries({ queryKey: ['adminUnreadCount'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ roomId, messageId }: { roomId: string; messageId: string }) =>
      deleteAdminChatMessage(roomId, messageId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminChatMessages', activeRoomId] });
      queryClient.invalidateQueries({ queryKey: ['adminChatRooms'] });
      queryClient.invalidateQueries({ queryKey: ['adminUnreadCount'] });
    },
  });

  const handleDeleteMessage = (messageId: string) => {
    if (!activeRoomId || deleteMutation.isPending) return;
    if (!window.confirm('Удалить сообщение? Оно исчезнет у всех участников чата.')) return;
    deleteMutation.mutate({ roomId: activeRoomId, messageId });
  };

  useEffect(() => {
    if (isTaskChats) return;
    if (!rooms || rooms.length === 0) return;
    // Ссылка из уведомления: после загрузки списка открываем `?room=<id>`, если
    // такая комната есть. Ключ навигации нужен, чтобы повторный клик по
    // уведомлению с тем же самым URL тоже переключал комнату.
    const navigationChanged = deepLinkNavigationRef.current !== location.key;
    deepLinkNavigationRef.current = location.key;
    if (navigationChanged && requestedRoomId) {
      const requestedRoom = rooms.find((room) => room.id === requestedRoomId);
      if (requestedRoom) {
        if (requestedRoom.id !== activeRoomId) {
          setActiveRoomId(requestedRoom.id);
          clearWsMessages();
          isInitialLoad.current = true;
        }
        return;
      }
    }
    // Без deep link или с неизвестной комнатой — прежнее поведение: первая комната.
    if (!activeRoomId) setActiveRoomId(rooms[0].id);
  }, [rooms, activeRoomId, requestedRoomId, location.key, clearWsMessages, isTaskChats]);

  useEffect(() => { isInitialLoad.current = true; }, [activeRoomId]);

  // Открытие комнаты на сервере гасит счётчик «Рабочих вопросов». Дожидаемся
  // ответа и перечитываем список, чтобы цифра исчезла сразу, а не после
  // следующего сообщения.
  useEffect(() => {
    if (!activeRoomId || isTaskChats || messagesFetching) return;
    if (readRoomRef.current === activeRoomId) return;
    readRoomRef.current = activeRoomId;
    queryClient.invalidateQueries({ queryKey: ['adminChatRooms'] });
  }, [activeRoomId, isTaskChats, messagesFetching, queryClient]);

  useEffect(() => {
    if (isInitialLoad.current && cachedMessages.length > 0) {
      scrollChatToBottom('auto');
      isInitialLoad.current = false;
    }
  }, [cachedMessages, scrollChatToBottom]);

  useEffect(() => {
    if (wsMessages.length > 0) scrollChatToBottom('smooth');
  }, [wsMessages, scrollChatToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || isFetchingNextPage || !hasNextPage) return;
    if (el.scrollTop < 100) {
      const prevHeight = el.scrollHeight;
      fetchNextPage().then(() => {
        requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - prevHeight; });
      });
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => scrollChatToBottom('smooth'), 100);
  }, [scrollChatToBottom]);

  const submitMessage = () => {
    if ((!inputText.trim() && !selectedFile) || !activeRoomId) return;
    sendMutation.mutate(
      { roomId: activeRoomId, text: inputText, file: selectedFile, reply: toQuotePayload(quote) },
      {
        onSuccess: () => {
          setSelectedFile(null);
          setFileError('');
          if (fileInputRef.current) fileInputRef.current.value = '';
          scrollToBottom();
        },
      },
    );
    setInputText('');
    setQuote(null);
    scrollToBottom();
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    submitMessage();
  };

  const handleStartQuote = useCallback(() => {
    if (!selection) return;
    setQuote(selection);
    clearSelection();
    window.getSelection()?.removeAllRanges();
    messageInputRef.current?.focus();
  }, [selection, clearSelection]);

  // Переход по цитате: если сообщение ещё не загружено, подгружаем старые страницы.
  useEffect(() => {
    if (!pendingQuote?.messageId) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const revealed = revealQuotedMessage(container, pendingQuote.messageId, {
      start: pendingQuote.selectionStart,
      end: pendingQuote.selectionEnd,
      text: pendingQuote.snippet ? decodeChatText(pendingQuote.snippet) : null,
    });
    if (revealed) {
      setPendingQuote(null);
      return;
    }
    if (hasNextPage && !isFetchingNextPage && quoteAttemptsRef.current < 5) {
      quoteAttemptsRef.current += 1;
      void fetchNextPage();
      return;
    }
    setPendingQuote(null);
  }, [pendingQuote, cachedMessages, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Переход из результатов поиска: догружаем историю, пока сообщение не найдётся.
  useEffect(() => {
    if (!pendingSearchHit) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    if (revealSearchMatch(container, pendingSearchHit.messageId, pendingSearchHit.term)) {
      setPendingSearchHit(null);
      return;
    }
    if (hasNextPage && !isFetchingNextPage && searchJumpAttemptsRef.current < CHAT_SEARCH_JUMP_MAX_PAGES) {
      searchJumpAttemptsRef.current += 1;
      void fetchNextPage();
      return;
    }
    setPendingSearchHit(null);
  }, [pendingSearchHit, cachedMessages, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const handleSearchJump = useCallback((message: ChatMessageData, query: string) => {
    searchJumpAttemptsRef.current = 0;
    setPendingSearchHit({ messageId: message.id, term: query });
  }, []);

  useEffect(() => {
    setQuote(null);
    setPendingQuote(null);
    quoteAttemptsRef.current = 0;
    setSearchOpen(false);
    setPendingSearchHit(null);
    searchJumpAttemptsRef.current = 0;
  }, [activeRoomId]);

  const handleEmojiPick = useCallback((token: string) => {
    const input = messageInputRef.current;
    // Caret input сохраняется и после перехода фокуса в поиск пикера.
    const { text, caret } = insertAtCursor(
      inputText,
      token,
      input?.selectionStart ?? undefined,
      input?.selectionEnd ?? undefined,
    );
    setInputText(text);
    sendTyping();
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(caret, caret);
    });
  }, [inputText, sendTyping]);

  const handleToggleReaction = useCallback(
    (message: ChatMessageData, emoji: string) => {
      // Сначала обновляем сообщение локально, затем подтверждаем результат на сервере.
      applyReactionUpdate(message.id, applyReactionToggle(message.reactions, emoji));
      reactionMutation.mutate({ messageId: message.id, emoji });
    },
    [applyReactionUpdate, reactionMutation.mutate],
  );

  const handleFileSelect = (files: FileList | null) => {
    setFileError('');
    if (!files || files.length === 0) return;
    const { valid, invalidFormat, tooLarge } = partitionFiles(files);
    if (invalidFormat.length > 0) {
      setSelectedFile(null);
      setFileError('Можно прикрепить PDF, JPG, PNG, DOC, DOCX, ZIP или MP3');
      return;
    }
    if (tooLarge.length > 0) {
      setSelectedFile(null);
      setFileError(`Превышен допустимый размер файла. ${FILE_SIZE_LIMITS_LABEL}.`);
      return;
    }
    setSelectedFile(valid[0] ?? null);
  };

  const handleQuoteAttachment = useCallback((msg: ChatMessageData, authorLabel: string) => {
    setQuote({
      messageId: msg.id,
      authorName: authorLabel,
      snippet: null,
      selectionStart: null,
      selectionEnd: null,
      attachmentFilename: msg.attachment_filename ?? null,
      deleted: false,
    });
    window.getSelection()?.removeAllRanges();
    messageInputRef.current?.focus();
  }, []);

  const renderAttachment = (msg: ChatMessageData, isOwn: boolean, authorLabel: string) => {
    if (!msg.attachment_filename || !msg.attachment_url) return null;
    return (
      <div className="mt-2 space-y-1.5">
        <div className="group/attach relative">
          <a
            href={msg.attachment_url}
            target="_blank"
            rel="noreferrer"
            translate="no"
            className={`flex items-center gap-3 rounded-lg border py-2 pl-3 pr-14 transition-colors ${
              isOwn
                ? 'border-slate-500 bg-slate-600 hover:bg-slate-800 text-white'
                : 'border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-900'
            }`}
          >
            <FileText className="w-5 h-5 flex-shrink-0" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{msg.attachment_filename}</span>
              {msg.attachment_size ? (
                <span className={`block text-xs ${isOwn ? 'text-slate-200' : 'text-gray-500'}`}>
                  {formatFileSize(msg.attachment_size)}
                </span>
              ) : null}
            </span>
          </a>
          {/* Место под «ответить» занято всегда: название файла не прыгает. */}
          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleQuoteAttachment(msg, authorLabel)}
              title="Ответить по документу"
              aria-label="Ответить по документу"
              className={`rounded-md p-1 opacity-0 transition-opacity group-hover/attach:opacity-100 focus:opacity-100 ${
                isOwn ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-gray-200/80 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Quote className="h-4 w-4" />
            </button>
            <DownloadChatAttachmentButton
              messageId={msg.id}
              filename={msg.attachment_filename}
              admin
              className={
                isOwn
                  ? 'rounded-md p-1 bg-white/20 text-white hover:bg-white/30'
                  : 'rounded-md p-1 bg-gray-200/80 text-gray-600 hover:bg-gray-200'
              }
            />
          </div>
        </div>
        {!isOwn && (
          <Link
            to={`/admin/documents-inbox?message=${msg.id}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            <Inbox className="h-3.5 w-3.5" />
            Прикрепить к клиенту
          </Link>
        )}
      </div>
    );
  };

  const allMessages = useMemo(() => {
    const combined = [
      ...cachedMessages,
      ...wsMessages.filter((wm) => wm.room_id === activeRoomId && !cachedMessages.some((m) => m.id === wm.id)),
    ];
    combined.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    return combined;
  }, [cachedMessages, wsMessages, activeRoomId]);

  const activeRoom = rooms?.find((r) => r.id === activeRoomId);

  return (
    <div className="h-[calc(100dvh-61px)] -m-4 lg:-m-8 flex overflow-hidden">
      <div className="w-96 bg-white border-r border-gray-200 flex flex-col">
        <div className="p-5 border-b border-gray-200">
          <h2 className="text-xl font-semibold text-gray-900 mb-1">
            {isTaskChats ? 'Чаты задач' : 'Чаты с партнёрами'}
          </h2>
          <p className="text-sm text-gray-500 mb-3">
            {wsConnected ? 'Подключено' : (
              <span className="flex items-center gap-1 text-orange-600"><WifiOff className="w-3 h-3" /> Переподключение...</span>
            )}
          </p>
          <div className="mb-3 flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1" role="tablist" aria-label="Тип чата">
            {teamRooms.data && <Link to={chats} role="tab" aria-selected={false}
              className="flex-1 whitespace-nowrap rounded-md px-2 py-2 text-xs font-medium text-blue-700">
              Команда{teamUnread ? ' · ' + teamUnread : ''}
            </Link>}
            {(([
              ['admin', 'Рабочие вопросы'],
              ['tech_support', 'Техподдержка'],
              ['tasks', 'Чаты задач'],
            ] as const).filter(([type]) => type !== 'tech_support' || isSuperAdmin)).map(([type, label]) => (
              <button key={type} type="button" role="tab" aria-selected={roomType === type}
                onClick={() => { setRoomType(type); setActiveRoomId(null); setShowJournal(false); clearWsMessages(); }}
                className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-2 text-xs font-medium ${roomType === type ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input type="text" translate="no" value={searchText} onChange={(e) => setSearchText(e.target.value)}
              placeholder={isTaskChats ? 'Поиск по задаче или партнёру...' : 'Поиск по партнёру...'}
              className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {isTaskChats ? (
            <TaskChatList
              search={debouncedSearch}
              activeTaskId={activeTaskChat?.task_id ?? null}
              onSelect={setActiveTaskChat}
            />
          ) : (
            <>
              {roomsLoading && <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>}
              {!roomsLoading && (rooms ?? []).length === 0 && (
                <div className="text-center text-gray-400 py-12">
                  <MessageSquare className="w-10 h-10 mx-auto mb-2" />
                  {debouncedSearch ? (
                    <p>Ничего не найдено</p>
                  ) : isSuperAdmin || roomType === 'tech_support' ? (
                    <p>Чатов пока нет</p>
                  ) : (
                    <>
                      <p>У вас пока нет чатов</p>
                      <p className="text-xs mt-1">За вами не закреплён ни один партнёр</p>
                    </>
                  )}
                </div>
              )}
              {(rooms ?? []).map((room) => (
                <button key={room.id}
                  translate="no"
                  onClick={() => { setActiveRoomId(room.id); clearWsMessages(); isInitialLoad.current = true; }}
                  className={`w-full p-4 flex items-center gap-3 border-b border-gray-100 hover:bg-gray-50 transition-colors ${activeRoomId === room.id ? 'bg-blue-50' : ''}`}>
                  <Avatar
                    src={room.partner_avatar_url}
                    name={room.partner_name}
                    fallbackText="П"
                    size="md"
                  />
                  <div className="flex-1 text-left min-w-0">
                    <div className="flex items-center justify-between">
                      <p className="font-medium text-gray-900 truncate">{room.partner_name ?? 'Партнёр'}</p>
                      {room.unread_count > 0 && <span className="bg-red-500 text-white text-xs rounded-full px-2 py-0.5 ml-2 flex-shrink-0">{room.unread_count}</span>}
                    </div>
                    <p className="text-sm text-gray-500 truncate">{renderChatText(room.last_message ?? 'Нет сообщений', emojiByCode)}</p>
                    {isSuperAdmin && roomType === 'admin' && (
                      <p className="text-xs text-gray-400 truncate">
                        {room.manager_name?.trim() ? `Ответственный: ${room.manager_name}` : 'Ответственный не назначен'}
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </>
          )}
        </div>
      </div>

      <div className="flex-1 flex flex-col bg-gray-50">
        {isTaskChats ? (
          <TaskChatThread chat={activeTaskChat} />
        ) : activeRoom ? (
          <>
            <div className="bg-white border-b border-gray-200 p-4 flex items-center gap-3">
              <Avatar
                src={activeRoom.partner_avatar_url}
                name={activeRoom.partner_name}
                fallbackText="П"
                size="md"
              />
              <div translate="no" className="min-w-0">
                <h3 className="font-semibold text-gray-900 truncate">{activeRoom.partner_name ?? 'Партнёр'}</h3>
                <p className="text-sm text-gray-500">{roomType === 'tech_support' ? 'Техническая поддержка' : 'Чат с партнёром'}</p>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSearchOpen((value) => !value)}
                  aria-label="Поиск по чату"
                  aria-pressed={searchOpen}
                  title="Поиск по чату"
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                    searchOpen
                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <Search className="h-4 w-4" />
                </button>
                {roomType === 'admin' && <button
                  type="button"
                  onClick={() => setShowJournal((value) => !value)}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                >
                  <History className="h-4 w-4" />
                  История изменений
                </button>}
              </div>
            </div>

            {showJournal && (
              <div className="border-b border-gray-200 bg-amber-50 px-6 py-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-900">
                  Изменения и удаления в Битрикс24
                </p>
                {eventsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-700" />
                ) : messageEvents.length === 0 ? (
                  <p className="text-sm text-amber-800">Изменений и удалений не зафиксировано.</p>
                ) : (
                  <div className="max-h-32 space-y-1 overflow-y-auto">
                    {messageEvents.map((event) => (
                      <p key={event.id} className="text-sm text-amber-900">
                        {event.event_type === 'updated' ? 'Сообщение изменено' : 'Сообщение удалено'} в Битрикс24
                        {' · '}{formatTime(event.event_at, tz)}
                        {' · '}ID {event.bitrix_message_id}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex min-h-0 flex-1">
              <div ref={scrollContainerRef} onScroll={handleScroll} className="min-w-0 flex-1 overflow-y-auto p-6 space-y-4">
                {isFetchingNextPage && <div className="flex justify-center py-2"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>}
                {messagesLoading && <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>}
                {!messagesLoading && allMessages.length === 0 && (
                  <div className="flex flex-col items-center justify-center h-full text-gray-400">
                    <MessageSquare className="w-12 h-12 mb-3" /><p className="text-lg font-medium">Нет сообщений</p><p className="text-sm">Напишите первое сообщение партнёру</p>
                  </div>
                )}
                {allMessages.map((msg) => {
                  const isAdmin = msg.sender_type === 'admin';
                  const senderLabel = isAdmin
                    ? (msg.sender_name?.trim() || 'Сотрудник')
                    : (msg.sender_name?.trim() || activeRoom.partner_name || 'Партнёр');
                  const quoteInMessage = quoteFromReply(msg.reply);
                  return (
                    <div
                      key={msg.id}
                      data-chat-message={msg.id}
                      data-chat-message-author={senderLabel}
                      className={`flex ${isAdmin ? 'justify-end' : 'justify-start'}`}
                    >
                      <div className={`relative max-w-md group flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}>
                        <div className={`mb-1 flex items-center gap-2${isAdmin ? ' flex-row-reverse' : ''}`}>
                          <Avatar
                            src={msg.sender_avatar_url}
                            name={msg.sender_name}
                            fallbackText={isAdmin ? 'Сотрудник' : activeRoom.partner_name}
                            size="xs"
                          />
                          <span className="max-w-[15rem] truncate text-xs text-gray-500">
                            {senderLabel}
                          </span>
                        </div>
                        <div translate="no" className={`rounded-2xl px-4 py-3 ${isAdmin ? 'bg-slate-700 text-white' : 'bg-white border border-gray-200 text-gray-900'}`}>
                          {quoteInMessage ? (
                            <ChatQuoteBlock quote={quoteInMessage} own={isAdmin} onNavigate={setPendingQuote} />
                          ) : null}
                          {msg.text ? <p data-chat-message-text className="whitespace-pre-wrap break-words">{renderChatText(msg.text, emojiByCode)}</p> : null}
                          {renderAttachment(msg, isAdmin, senderLabel)}
                        </div>
                        <ReactionBar
                          reactions={msg.reactions}
                          emojiByCode={emojiByCode}
                          alignEnd={isAdmin}
                          onToggle={(emoji) => handleToggleReaction(msg, emoji)}
                        />
                        <div className={`flex items-center gap-0.5 mt-1 ${isAdmin ? 'justify-end' : 'justify-start'}`}>
                          <span className="text-xs text-gray-500">{formatTime(msg.created_at, tz)}</span>
                          {isAdmin && <MessageStatus status={msg.delivery_status} />}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(msg.id)}
                          disabled={deleteMutation.isPending}
                          aria-label="Удалить сообщение"
                          title="Удалить сообщение"
                          className="absolute -top-2 -right-2 z-10 rounded-full border border-gray-200 bg-white p-1 text-gray-400 opacity-0 shadow-sm transition-opacity hover:border-red-200 hover:text-red-600 group-hover:opacity-100 disabled:cursor-not-allowed"
                        >
                          {deleteMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
              {searchOpen && activeRoomId ? (
                <ChatSearchPanel
                  roomId={activeRoomId}
                  scope="admin"
                  timezone={tz}
                  onClose={() => setSearchOpen(false)}
                  onJump={handleSearchJump}
                />
              ) : null}
            </div>

            <div className="bg-white border-t border-gray-200 p-4">
              {activeRoomId && typingUsers[activeRoomId] && (
                <p className="text-xs text-gray-400 mb-2 animate-pulse">Партнёр печатает...</p>
              )}
              {quote ? <QuoteComposerBar quote={quote} onClear={() => setQuote(null)} accent="slate" /> : null}
              {selectedFile && (
                <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-600 flex-shrink-0" />
                    <span translate="no" className="truncate text-sm font-medium text-gray-900">{selectedFile.name}</span>
                    <span className="text-xs text-gray-500 flex-shrink-0">{formatFileSize(selectedFile.size)}</span>
                  </div>
                  <button
                    type="button"
                    className="rounded-md p-1 text-gray-500 hover:bg-white hover:text-gray-700"
                    onClick={() => {
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    aria-label="Убрать файл"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
              {fileError && <p className="mb-2 text-xs text-red-600">{fileError}</p>}
              <form onSubmit={handleSend} className="flex items-end gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept={ALLOWED_FILE_EXTENSIONS.join(',')}
                  onChange={(e) => handleFileSelect(e.target.files)}
                />
                <button
                  type="button"
                  className="p-3 border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 transition-colors"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Прикрепить файл"
                >
                  <Paperclip className="w-5 h-5" />
                </button>
                <EmojiPicker onPick={handleEmojiPick} />
              <ChatTextInput
                inputRef={messageInputRef}
              value={inputText}
              onChange={(value) => {
                setInputText(value);
                sendTyping();
              }}
              onSend={submitMessage}
            />
                <button type="submit" disabled={sendMutation.isPending}
                  className="px-6 py-3 bg-slate-700 text-white rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-2 disabled:opacity-50">
                  {sendMutation.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />} Отправить
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-400">
            <div className="text-center"><MessageSquare className="w-16 h-16 mx-auto mb-4" /><p className="text-xl font-medium">Выберите чат</p><p className="text-sm mt-1">Выберите партнёра из списка слева</p></div>
          </div>
        )}
      </div>
      {selection ? <QuoteActionButton selection={selection} onQuote={handleStartQuote} /> : null}
    </div>
  );
}
