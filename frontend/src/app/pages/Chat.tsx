import { renderChatText } from '@/app/utils/chatText';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Send, User, Bot, Loader2, WifiOff, Paperclip, FileText, X, LifeBuoy, Check, Quote, Search } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import {
  fetchChatRooms,
  fetchChatMessages,
  sendChatAttachment,
  sendChatMessage,
  ChatMessageData,
  ChatRoomData,
} from '../api/chat';
import { useWsChat } from '../hooks/useWsChat';
import { useToggleChatReaction } from '../hooks/useChatReactions';
import { applyReactionToggle } from '../utils/reactions';
import ReactionBar from '../components/ReactionBar';
import { useMyManager } from '../hooks/useProfile';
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
import Avatar from '../components/Avatar';
import { formatTime } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import { ALLOWED_FILE_EXTENSIONS, formatFileSize, FILE_SIZE_LIMITS_LABEL, partitionFiles } from '../utils/files';

const PAGE_SIZE = 20;

const ROOM_TYPE_CONFIG: Record<string, { name: string; description: string; icon: typeof User; color: string }> = {
  admin: { name: 'Администратор', description: 'Рабочие вопросы по сотрудничеству', icon: User, color: 'bg-blue-600' },
  tech_support: { name: 'Техподдержка', description: 'Помощь с работой кабинета', icon: LifeBuoy, color: 'bg-teal-600' },
  arbitration_manager: { name: 'Арбитражный управляющий', description: 'Менеджер дела', icon: User, color: 'bg-slate-400' },
  assistant: { name: 'Помощник АУ', description: 'Петрова Анна Сергеевна', icon: User, color: 'bg-slate-400' },
  ai_assistant: { name: 'Нейропомощник', description: 'Искусственный интеллект', icon: Bot, color: 'bg-slate-400' },
};

function isActiveRoom(room: ChatRoomData): boolean {
  return room.type === 'admin' || room.type === 'tech_support';
}

export default function Chat() {
  const tz = useTimezone();
  const { data: manager } = useMyManager();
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
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollContainerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const isInitialLoad = useRef(true);
  const queryClient = useQueryClient();

  const { wsMessages, wsConnected, typingUsers, sendTyping, clearWsMessages, applyReactionUpdate } = useWsChat(activeRoomId, {
    roomsQueryKey: ['chatRooms'],
    unreadQueryKey: ['partnerUnreadCount'],
    messagesQueryPrefix: 'chatMessages',
    readerRole: 'partner',
    ownSenderType: 'user',
  });
  const { selection, clear: clearSelection } = useTextQuote(Boolean(activeRoomId));

  const reactionMutation = useToggleChatReaction(applyReactionUpdate, 'chatMessages');

  const { data: rooms } = useQuery({ queryKey: ['chatRooms'], queryFn: fetchChatRooms });

  const {
    data: messagesData,
    isLoading: messagesLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['chatMessages', activeRoomId],
    queryFn: ({ pageParam }) => fetchChatMessages(activeRoomId!, { limit: PAGE_SIZE, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.length < PAGE_SIZE ? undefined : lastPage[0]?.id),
    enabled: !!activeRoomId,
    refetchInterval: 15_000,
  });

  const cachedMessages = useMemo(() => (messagesData?.pages ?? []).flat(), [messagesData]);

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
    }) => (file ? sendChatAttachment(roomId, text, file, reply) : sendChatMessage(roomId, text, reply)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chatMessages', activeRoomId] });
      queryClient.invalidateQueries({ queryKey: ['chatRooms'] });
    },
  });

  useEffect(() => {
    if (rooms && rooms.length > 0 && !activeRoomId) {
      const adminRoom = rooms.find((r) => r.type === 'admin');
      setActiveRoomId(adminRoom?.id ?? rooms[0].id);
    }
  }, [rooms, activeRoomId]);

  useEffect(() => { isInitialLoad.current = true; }, [activeRoomId]);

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

  // Переход из результатов поиска: лента уже загружена не вся, поэтому
  // подкручиваем историю, пока нужное сообщение не появится в разметке.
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

  // В другой комнате прошлые цитата и поиск неактуальны.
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
      <div className="group/attach relative mt-2">
        <a
          href={msg.attachment_url}
          target="_blank"
          rel="noreferrer"
          translate="no"
          className={`flex items-center gap-3 rounded-lg border py-2 pl-3 pr-14 transition-colors ${
            isOwn
              ? 'border-blue-400 bg-blue-500 hover:bg-blue-700 text-white'
              : 'border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-900'
          }`}
        >
          <FileText className="w-5 h-5 flex-shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{msg.attachment_filename}</span>
            {msg.attachment_size ? (
              <span className={`block text-xs ${isOwn ? 'text-blue-100' : 'text-gray-500'}`}>
                {formatFileSize(msg.attachment_size)}
              </span>
            ) : null}
          </span>
        </a>
        {/* Кнопки держим в одном месте: место под «ответить» занято всегда,
            чтобы название файла не прыгало при наведении. */}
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
            className={
              isOwn
                ? 'rounded-md p-1 bg-white/20 text-white hover:bg-white/30'
                : 'rounded-md p-1 bg-gray-200/80 text-gray-600 hover:bg-gray-200'
            }
          />
        </div>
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
  const activeConfig = activeRoom ? (ROOM_TYPE_CONFIG[activeRoom.type] ?? ROOM_TYPE_CONFIG.admin) : ROOM_TYPE_CONFIG.admin;
  const ActiveIcon = activeConfig.icon;
  const isCurrentRoomActive = activeRoom ? isActiveRoom(activeRoom) : false;
  const activeManager = activeRoom?.type === 'admin' ? manager : null;
  const activeRoomTitle = activeManager?.full_name?.trim() || activeConfig.name;

  return (
    <div className="h-[calc(100vh-53px)] flex">
      <div className="w-80 bg-white border-r border-gray-200 flex flex-col">
        <div className="p-6 border-b border-gray-200">
          <h2 className="text-xl font-semibold text-gray-900">Чаты</h2>
          <p className="text-sm text-gray-600 mt-1">
            {wsConnected ? 'Подключено' : (
              <span className="flex items-center gap-1 text-orange-600">
                <WifiOff className="w-3 h-3" /> Переподключение...
              </span>
            )}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          {(rooms ?? []).filter(isActiveRoom).map((room) => {
            const cfg = ROOM_TYPE_CONFIG[room.type] ?? ROOM_TYPE_CONFIG.admin;
            const Icon = cfg.icon;
            const isManagerRoom = room.type === 'admin' && !!manager;
            const roomTitle =
              room.type === 'admin' ? (manager?.full_name?.trim() || cfg.name) : cfg.name;
            const roomDescription =
              room.type === 'admin' && manager
                ? manager.position?.trim() || 'Персональный администратор'
                : cfg.description;
            return (
              <button
                key={room.id}
                translate="no"
                onClick={() => { setActiveRoomId(room.id); clearWsMessages(); isInitialLoad.current = true; }}
                className={`w-full p-4 flex items-center gap-3 border-b border-gray-100 transition-colors ${
                  activeRoomId === room.id ? 'bg-blue-50 hover:bg-blue-50' : 'hover:bg-gray-50'
                }`}
              >
                {isManagerRoom ? (
                  <Avatar
                    src={manager?.avatar_url}
                    name={manager?.full_name}
                    fallbackText="А"
                    size="md"
                  />
                ) : (
                  <div className={`w-10 h-10 ${cfg.color} rounded-full flex items-center justify-center flex-shrink-0`}>
                    <Icon className="w-5 h-5 text-white" />
                  </div>
                )}
                <div className="flex-1 min-w-0 text-left">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-gray-900 truncate">{roomTitle}</p>
                    {room.unread_count > 0 && <span className="bg-blue-600 text-white text-xs rounded-full px-2 py-0.5 flex-shrink-0">{room.unread_count}</span>}
                  </div>
                  {isManagerRoom && manager?.position?.trim() && (
                    <p className="text-xs text-blue-700 truncate">{manager.position}</p>
                  )}
                  <p className="text-sm truncate text-gray-500">
                    {renderChatText(room.last_message ?? roomDescription, emojiByCode)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 flex flex-col bg-gray-50">
        <div className="bg-white border-b border-gray-200 p-4 flex items-center gap-3">
          {activeManager ? (
            <Avatar
              src={activeManager.avatar_url}
              name={activeManager.full_name}
              fallbackText="А"
              size="md"
            />
          ) : (
            <div className={`w-10 h-10 ${isCurrentRoomActive ? activeConfig.color : 'bg-gray-300'} rounded-full flex items-center justify-center`}>
              <ActiveIcon className="w-5 h-5 text-white" />
            </div>
          )}
          <div translate="no" className="min-w-0">
            <h3 className="font-semibold text-gray-900 truncate">{activeRoomTitle}</h3>
            <p className="text-sm text-gray-600 truncate">
              {activeManager
                ? activeManager.position?.trim() || 'Персональный администратор'
                : activeConfig.description}
            </p>
            {activeManager?.working_hours?.trim() && (
              <p className="text-xs text-gray-500 mt-0.5">Работает: {activeManager.working_hours}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSearchOpen((value) => !value)}
            aria-label="Поиск по чату"
            aria-pressed={searchOpen}
            title="Поиск по чату"
            className={`ml-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              searchOpen
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-gray-300 text-gray-600 hover:bg-gray-50'
            }`}
          >
            <Search className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div ref={scrollContainerRef} onScroll={handleScroll} className="min-w-0 flex-1 overflow-y-auto p-6 space-y-4">
            {isFetchingNextPage && <div className="flex justify-center py-2"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>}
            {messagesLoading && <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>}
            {!messagesLoading && allMessages.length === 0 && isCurrentRoomActive && (
              <div className="flex flex-col items-center justify-center h-full text-gray-400">
                <ActiveIcon className="w-12 h-12 mb-3" /><p className="text-lg font-medium">Начните диалог: {activeConfig.name}</p><p className="text-sm">Напишите ваш первый вопрос</p>
              </div>
            )}
            {allMessages.map((msg) => {
              const isUser = msg.sender_type === 'user';
              if (msg.sender_type === 'system') {
                return (
                  <div key={msg.id} className="flex justify-center px-4">
                    <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
                      <Check className="h-3.5 w-3.5 flex-shrink-0" />
                      <span className="break-words">{renderChatText(msg.text, emojiByCode)}</span>
                    </div>
                  </div>
                );
              }
              const quoteInMessage = quoteFromReply(msg.reply);
              const senderLabel = msg.sender_name?.trim() || (isUser ? 'Партнёр' : activeRoomTitle);
              return (
                <div
                  key={msg.id}
                  data-chat-message={msg.id}
                  data-chat-message-author={senderLabel}
                  className={`flex items-start gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <Avatar
                      src={msg.sender_avatar_url}
                      name={msg.sender_name}
                      fallbackText={activeRoom?.type === 'admin' ? manager?.full_name : activeConfig.name}
                      size="sm"
                      className="mt-1"
                    />
                  )}
                  <div className="max-w-md">
                    <div translate="no" className={`rounded-2xl px-4 py-3 ${isUser ? 'bg-blue-600 text-white' : 'bg-white border border-gray-200 text-gray-900'}`}>
                      {quoteInMessage ? (
                        <ChatQuoteBlock quote={quoteInMessage} own={isUser} onNavigate={setPendingQuote} />
                      ) : null}
                      {msg.text ? <p data-chat-message-text className="whitespace-pre-wrap break-words">{renderChatText(msg.text, emojiByCode)}</p> : null}
                      {renderAttachment(msg, isUser, senderLabel)}
                    </div>
                    <ReactionBar
                      reactions={msg.reactions}
                      emojiByCode={emojiByCode}
                      alignEnd={isUser}
                      onToggle={(emoji) => handleToggleReaction(msg, emoji)}
                    />
                    <div className={`flex items-center gap-0.5 mt-1 ${isUser ? 'justify-end' : 'justify-start'}`}>
                      <span className="text-xs text-gray-500">{formatTime(msg.created_at, tz)}</span>
                      {isUser && (msg.delivery_status === 'read' || msg.delivery_status === 'delivered') && (
                        <MessageStatus status={msg.delivery_status} />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
          {searchOpen && activeRoomId ? (
            <ChatSearchPanel
              roomId={activeRoomId}
              scope="partner"
              timezone={tz}
              onClose={() => setSearchOpen(false)}
              onJump={handleSearchJump}
            />
          ) : null}
        </div>

        <div className="bg-white border-t border-gray-200 p-4">
          {activeRoomId && typingUsers[activeRoomId] && (
            <p className="text-xs text-gray-400 mb-2 animate-pulse">Печатает...</p>
          )}
          {quote ? <QuoteComposerBar quote={quote} onClear={() => setQuote(null)} accent="blue" /> : null}
          {selectedFile && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600 flex-shrink-0" />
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
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2 disabled:opacity-50">
              {sendMutation.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />} Отправить
            </button>
          </form>
        </div>
      </div>
      {selection ? <QuoteActionButton selection={selection} onQuote={handleStartQuote} /> : null}
    </div>
  );
}
