import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { ChatRoomData } from '../api/chat';

const chatApi = vi.hoisted(() => ({
  fetchAdminChatRooms: vi.fn(),
  fetchAdminChatMessages: vi.fn(),
  fetchAdminChatMessageEvents: vi.fn(),
  sendAdminChatAttachment: vi.fn(),
  sendAdminChatMessage: vi.fn(),
  deleteAdminChatMessage: vi.fn(),
  downloadChatAttachment: vi.fn(),
}));

const chatWs = vi.hoisted(() => ({ clearWsMessages: vi.fn() }));

const tasksApi = vi.hoisted(() => ({
  TASK_CHAT_PAGE_SIZE: 50,
  markAllTaskChatsRead: vi.fn(),
  fetchTaskChats: vi.fn(),
  fetchTaskMessages: vi.fn(),
  sendTaskMessage: vi.fn(),
}));

vi.mock('../api/chat', () => chatApi);
vi.mock('../api/tasks', () => tasksApi);
vi.mock('../hooks/useWsChat', () => ({
  useWsChat: () => ({
    wsMessages: [],
    wsConnected: false,
    typingUsers: {},
    sendTyping: vi.fn(),
    clearWsMessages: chatWs.clearWsMessages,
    applyReactionUpdate: vi.fn(),
  }),
}));
vi.mock('../hooks/useChatReactions', () => ({
  useToggleChatReaction: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../hooks/useEmoji', () => ({
  useEmojiMap: () => new Map(),
  useEmojiCatalog: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
}));

import AdminChat from './AdminChat';
import { useAuthStore } from '../store/authStore';

const rooms: ChatRoomData[] = [
  {
    id: 'room-a',
    partner_id: 'partner-a',
    type: 'admin',
    created_at: '2026-01-01T10:00:00Z',
    last_message: 'Привет',
    last_message_at: '2026-12-31T21:02:00Z',
    unread_count: 2,
    partner_name: 'Альфа',
    partner_avatar_url: null,
  },
  {
    id: 'room-b',
    partner_id: 'partner-b',
    type: 'admin',
    created_at: '2026-01-02T10:00:00Z',
    last_message: 'Здравствуйте',
    unread_count: 1,
    partner_name: 'Бета',
    partner_avatar_url: null,
  },
];

const taskChats = [
  {
    task_id: 'task-a',
    title: 'Позвонить клиенту',
    status: 'in_progress' as const,
    partner_name: 'Альфа',
    client_name: null,
    last_message: 'Готово',
    last_message_author: 'Альфа',
    last_message_at: '2026-01-03T10:00:00Z',
    last_message_is_mine: false,
    unread_count: 2,
  },
  {
    task_id: 'task-b',
    title: 'Собрать документы',
    status: 'pending' as const,
    partner_name: 'Бета',
    client_name: null,
    last_message: 'Сейчас отправлю',
    last_message_author: 'Админ',
    last_message_at: '2026-01-02T10:00:00Z',
    last_message_is_mine: true,
    unread_count: 0,
  },
];

const taskMessages = [
  {
    id: 'msg-1',
    task_id: 'task-a',
    author_id: 'partner-a',
    author_name: 'Альфа',
    author_role: 'partner',
    text: 'Готово',
    created_at: '2026-01-03T10:00:00Z',
    is_mine: false,
    bitrix_sync_status: 'synced',
    bitrix_sync_error_code: null,
  },
];

function renderChat(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const router = createMemoryRouter([{ path: '/admin/chat', element: <AdminChat /> }], {
    initialEntries: [initialEntry],
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const activeRoomHeading = () => screen.findByRole('heading', { level: 3 });

beforeEach(() => {
  vi.clearAllMocks();
  chatApi.fetchAdminChatRooms.mockResolvedValue(rooms);
  chatApi.fetchAdminChatMessages.mockResolvedValue([]);
  chatApi.fetchAdminChatMessageEvents.mockResolvedValue([]);
  tasksApi.fetchTaskChats.mockResolvedValue(taskChats);
  tasksApi.fetchTaskMessages.mockResolvedValue(taskMessages);
  // jsdom не умеет прокрутку: чат зовёт scrollTo, когда показывает сообщения.
  Element.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null });
});

describe('AdminChat: deep link ?room=<id>', () => {
  it('does not mark a hidden conversation as read on mobile', async () => {
    const width = window.innerWidth;
    Object.defineProperty(window,'innerWidth',{configurable:true,value:375});
    try {
      renderChat('/admin/chat');
      fireEvent.click(await screen.findByText('Бета'));
      expect(await activeRoomHeading()).toHaveTextContent('Бета');
      expect(chatApi.fetchAdminChatMessages).not.toHaveBeenCalledWith('room-a',expect.anything());
      fireEvent.click(screen.getByText('К списку чатов'));
      await waitFor(() => expect(screen.queryByRole('heading',{level:3})).toBeNull());
    } finally {
      Object.defineProperty(window,'innerWidth',{configurable:true,value:width});
    }
  });

  it('opens the room from the URL once the rooms are loaded', async () => {
    renderChat('/admin/chat?room=room-b');

    expect(await activeRoomHeading()).toHaveTextContent('Бета');
    await waitFor(() =>
      expect(chatApi.fetchAdminChatMessages).toHaveBeenCalledWith('room-b', {
        limit: 20,
        before: undefined,
      }),
    );
    // Переключение комнаты по ссылке ведёт себя как ручной клик: старые WS-сообщения сброшены.
    expect(chatWs.clearWsMessages).toHaveBeenCalled();
  });

  it('falls back to the first room when the URL has no room', async () => {
    renderChat('/admin/chat');

    expect(await activeRoomHeading()).toHaveTextContent('Альфа');
  });

  it('falls back to the first room when the linked room is not in the list', async () => {
    renderChat('/admin/chat?room=deleted-room');

    expect(await activeRoomHeading()).toHaveTextContent('Альфа');
  });

  it('re-opens the linked room when the bell navigates to the same URL again', async () => {
    const router = renderChat('/admin/chat?room=room-b');
    expect(await activeRoomHeading()).toHaveTextContent('Бета');

    fireEvent.click(screen.getByText('Альфа'));
    expect(await activeRoomHeading()).toHaveTextContent('Альфа');

    await act(async () => {
      await router.navigate('/admin/chat?room=room-b');
    });
    expect(await activeRoomHeading()).toHaveTextContent('Бета');
  });
});

describe('AdminChat: счётчики в «Рабочих вопросах»', () => {
  it('показывает число непрочитанных у каждой комнаты', async () => {
    renderChat('/admin/chat');

    expect(await screen.findByText('Альфа')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });
});

describe('AdminChat: доступ к техподдержке', () => {
  it('скрывает вкладку техподдержки у обычного админа', async () => {
    useAuthStore.setState({ user: { id: 'admin-1', email: 'admin@test.com', role: 'admin' } });
    renderChat('/admin/chat');

    expect(await screen.findByText('Партнёры')).toBeInTheDocument();
    expect(screen.queryByRole('tab', {name:'Техподдержка'})).toBeNull();
  });

  it('показывает вкладку техподдержки суперадмину', async () => {
    useAuthStore.setState({ user: { id: 'super-1', email: 'super@test.com', role: 'super_admin' } });
    renderChat('/admin/chat');

    expect(await screen.findByRole('tab', {name:'Техподдержка'})).toBeInTheDocument();
  });
});

describe('AdminChat: вкладка «Чаты задач»', () => {
  it('показывает только задачи с перепиской и счётчик непрочитанных', async () => {
    renderChat('/admin/chat');

    fireEvent.click(await screen.findByRole('tab', { name: 'Задачи' }));

    expect(await screen.findByText('Позвонить клиенту')).toBeInTheDocument();
    expect(screen.getByText('Собрать документы')).toBeInTheDocument();
    expect(tasksApi.fetchTaskChats).toHaveBeenCalled();
    // Вкладка задач не запрашивает чаты с партнёрами повторно и не открывает комнату.
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Вы: Сейчас отправлю')).toBeInTheDocument();
  });

  it('фильтрует все страницы и возвращает полный список', async () => {
    tasksApi.fetchTaskChats.mockResolvedValueOnce(taskChats).mockResolvedValueOnce([taskChats[0]]);
    renderChat('/admin/chat?tab=tasks');
    const filter = await screen.findByRole('button', { name: 'Только непрочитанные' });
    expect(await screen.findByText('Собрать документы')).toBeInTheDocument();
    fireEvent.click(filter);
    await waitFor(() => expect(tasksApi.fetchTaskChats).toHaveBeenCalledWith(undefined, true, 0));
    expect(await screen.findByText('Позвонить клиенту')).toBeInTheDocument();
    expect(screen.queryByText('Собрать документы')).not.toBeInTheDocument();
    expect(filter).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(filter);
    expect(await screen.findByText('Собрать документы')).toBeInTheDocument();
  });

  it('автоматически загружает следующую страницу, не открывая чаты', async () => {
    let intersect = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect = disconnect;
    });
    try {
      const page = Array.from({ length: 50 }, (_, i) => ({ ...taskChats[0], task_id: String(i), title: 'Чат ' + i }));
      tasksApi.fetchTaskChats.mockResolvedValueOnce(page).mockResolvedValueOnce([page[49], taskChats[1]]);
      renderChat('/admin/chat?tab=tasks');
      expect(await screen.findByText('Показать ещё')).toBeInTheDocument();
      act(() => intersect());
      expect(await screen.findByText('Собрать документы')).toBeInTheDocument();
      expect(tasksApi.fetchTaskChats).toHaveBeenCalledWith(undefined, false, 50);
      expect(screen.getAllByText('Чат 49')).toHaveLength(1);
      expect(screen.queryByText('Показать ещё')).not.toBeInTheDocument();
      expect(tasksApi.fetchTaskMessages).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('требует подтверждения и обновляет список после прочтения', async () => {
    tasksApi.markAllTaskChatsRead.mockResolvedValue(undefined);
    renderChat('/admin/chat?tab=tasks');
    await screen.findByText('Позвонить клиенту');
    const read = screen.getByRole('button', { name: 'Прочитать всё' });
    fireEvent.click(read);
    fireEvent.click(await screen.findByRole('button', { name: 'Отмена' }));
    expect(tasksApi.markAllTaskChatsRead).not.toHaveBeenCalled();
    tasksApi.fetchTaskChats.mockResolvedValue(taskChats.map(chat => ({ ...chat, unread_count: 0 })));
    fireEvent.click(read);
    fireEvent.click(await screen.findByRole('button', { name: 'Отметить прочитанными' }));
    await waitFor(() => expect(tasksApi.markAllTaskChatsRead).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(read).toBeDisabled());
    expect(screen.queryByText('2')).not.toBeInTheDocument();
  });

  it('открывает переписку задачи в правой колонке', async () => {
    renderChat('/admin/chat');

    fireEvent.click(await screen.findByRole('tab', { name: 'Задачи' }));
    fireEvent.click(await screen.findByText('Позвонить клиенту'));

    const heading = await screen.findByRole('heading', { level: 3 });
    expect(heading).toHaveTextContent('Позвонить клиенту');
    await waitFor(() => expect(tasksApi.fetchTaskMessages).toHaveBeenCalledWith('task-a'));
    expect(screen.getByRole('link', { name: /Открыть задачу/ })).toHaveAttribute('href', '/admin/tasks/task-a');
    expect(screen.getByText('Готово', { selector: 'div' })).toBeInTheDocument();
  });

  it('пишет пустое состояние, когда переписки по задачам нет', async () => {
    tasksApi.fetchTaskChats.mockResolvedValue([]);
    renderChat('/admin/chat');

    fireEvent.click(await screen.findByRole('tab', { name: 'Задачи' }));

    expect(await screen.findByText('Пока нет обсуждений по задачам')).toBeInTheDocument();
  });

  it('возвращает чаты с партнёрами при переключении обратно', async () => {
    renderChat('/admin/chat');

    fireEvent.click(await screen.findByRole('tab', { name: 'Задачи' }));
    expect(await screen.findByText('Позвонить клиенту')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Партнёры' }));
    expect(await activeRoomHeading()).toHaveTextContent('Альфа');
  });
});

describe('AdminChat: даты сообщений', () => {
  it('показывает дату каждой реплики и один разделитель на московские сутки', async () => {
    const base = {room_id: 'room-a', delivery_status: 'sent', reactions: []};
    chatApi.fetchAdminChatMessages.mockResolvedValue([
      {...base, id:'b', sender_type:'admin', text:'Ответ', created_at:'2026-12-31T21:00:00'},
      {...base, id:'a', sender_type:'user', text:'Вопрос', created_at:'2026-12-31T20:59:00Z'},
      {...base, id:'c', sender_type:'user', text:'Спасибо', created_at:'2027-01-01T00:02:00+03:00'},
    ]);
    renderChat('/admin/chat');
    await screen.findByText('Спасибо');
    expect(screen.getAllByText(/31 декабря 2026/)).toHaveLength(1);
    expect(screen.getAllByText(/1 января 2027/)).toHaveLength(1);
    expect(Array.from(document.querySelectorAll('[data-chat-message] time'), item => item.textContent)).toEqual([
      '31.12.2026, 23:59', '01.01.2027, 00:00', '01.01.2027, 00:02',
    ]);
    expect(screen.getByText('01.01.27, 00:02')).toHaveAttribute('title','01.01.2027, 00:02');
  });
});

describe('AdminChat: файлы в сообщениях', () => {
  it('даёт скачать вложение через админский адрес', async () => {
    useAuthStore.setState({ user: { id: 'admin-1', email: 'admin@test.com', role: 'admin' } });
    chatApi.downloadChatAttachment.mockResolvedValue(undefined);
    chatApi.fetchAdminChatMessages.mockResolvedValue([
      {
        id: 'msg-file',
        room_id: 'room-a',
        sender_type: 'user',
        text: '',
        delivery_status: 'sent',
        bitrix_sync_status: 'not_scheduled',
        created_at: '2026-01-01T10:00:00Z',
        reactions: [],
        attachment_url: 'https://storage.example/file',
        attachment_filename: 'Определение.pdf',
        attachment_size: 113152,
        attachment_mime_type: 'application/pdf',
      },
    ]);
    renderChat('/admin/chat');

    const button = await screen.findByRole('button', { name: 'Скачать: Определение.pdf' });
    fireEvent.click(button);

    await waitFor(() =>
      expect(chatApi.downloadChatAttachment).toHaveBeenCalledWith('msg-file', 'Определение.pdf', {
        admin: true,
      }),
    );
  });
});

describe('AdminChat: ввод сообщения', () => {
  it('Enter отправляет, Shift+Enter оставляет текст в поле', async () => {
    chatApi.sendAdminChatMessage.mockResolvedValue({
      id: 'msg-new',
      room_id: 'room-a',
      sender_type: 'admin',
      text: 'Первая строка',
      delivery_status: 'sent',
      bitrix_sync_status: 'not_scheduled',
      created_at: '2026-01-01T10:00:00Z',
      reactions: [],
    });
    renderChat('/admin/chat');

    expect(await activeRoomHeading()).toHaveTextContent('Альфа');
    const field = screen.getByLabelText('Сообщение') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Первая строка' } });

    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(chatApi.sendAdminChatMessage).not.toHaveBeenCalled();
    expect(field.value).toBe('Первая строка');

    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(chatApi.sendAdminChatMessage).toHaveBeenCalledWith('room-a', 'Первая строка', undefined),
    );
    await waitFor(() => expect(field.value).toBe(''));
  });

  it('показывает переносы строк в отправленном сообщении', async () => {
    chatApi.fetchAdminChatMessages.mockResolvedValue([
      {
        id: 'msg-multi',
        room_id: 'room-a',
        sender_type: 'user',
        text: 'Первая строка\nВторая строка',
        delivery_status: 'sent',
        bitrix_sync_status: 'not_scheduled',
        created_at: '2026-01-01T10:00:00Z',
        reactions: [],
      },
    ]);
    renderChat('/admin/chat');

    const bubble = await screen.findByText(/Первая строка/);
    expect(bubble).toHaveClass('whitespace-pre-wrap');
    expect(bubble.textContent).toBe('Первая строка\nВторая строка');
  });
});
