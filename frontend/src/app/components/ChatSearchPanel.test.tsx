import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { ChatMessageData } from '../api/chat';

const chatApi = vi.hoisted(() => ({
  searchChatMessages: vi.fn(),
  searchAdminChatMessages: vi.fn(),
}));
vi.mock('../api/chat', () => chatApi);

import ChatSearchPanel, { type ChatSearchPanelProps } from './ChatSearchPanel';

function message(overrides: Partial<ChatMessageData> = {}): ChatMessageData {
  return {
    id: 'msg-1',
    room_id: 'room-1',
    sender_id: 'user-1',
    sender_type: 'admin',
    sender_name: 'Тамара Протацкая',
    sender_avatar_url: null,
    text: 'Все реквизиты направила файлом',
    delivery_status: 'sent',
    bitrix_sync_status: 'not_scheduled',
    reactions: [],
    created_at: '2026-12-11T06:00:00',
    ...overrides,
  };
}

function renderPanel(overrides: Partial<ChatSearchPanelProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: ChatSearchPanelProps = {
    roomId: 'room-1',
    scope: 'partner',
    timezone: 'Europe/Moscow',
    onClose: vi.fn(),
    onJump: vi.fn(),
    ...overrides,
  };
  render(
    <QueryClientProvider client={client}>
      <ChatSearchPanel {...props} />
    </QueryClientProvider>,
  );
  return props;
}

function typeQuery(value: string) {
  fireEvent.change(screen.getByLabelText('Текст для поиска по чату'), { target: { value } });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('ChatSearchPanel', () => {
  it('до ввода просит минимум два символа и не ходит на сервер', () => {
    renderPanel();

    expect(screen.getByText('Введите минимум 2 символа')).toBeInTheDocument();
    typeQuery('р');
    expect(chatApi.searchChatMessages).not.toHaveBeenCalled();
  });

  it('ищет по вводу, показывает count и подсвечивает совпадение', async () => {
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
    chatApi.searchChatMessages.mockResolvedValue({
      query: 'рек',
      total: 2,
      items: [
        message({ id: 'msg-1', text: 'Все реквизиты направила файлом' }),
        message({ id: 'msg-2', text: 'Реквизиты те же', created_at: '2026-12-09T06:00:00' }),
      ],
    });

    renderPanel();
    typeQuery('рек');

    await waitFor(() =>
      expect(chatApi.searchChatMessages).toHaveBeenCalledWith('room-1', 'рек', { limit: 30 }),
    );
    expect(await screen.findByText('Найдено 2')).toBeInTheDocument();
    expect(screen.getAllByText('рек').length).toBeGreaterThan(0);
    expect(screen.getByText('Сегодня')).toBeInTheDocument();
  });

  it('клик по результату передаёт сообщение и запрос на переход', async () => {
    chatApi.searchChatMessages.mockResolvedValue({
      query: 'рек',
      total: 1,
      items: [message({ id: 'msg-9', text: 'Все реквизиты направила файлом' })],
    });

    const props = renderPanel();
    typeQuery('рек');
    await screen.findByText('Найдено 1');

    fireEvent.click(screen.getByText('рек'));

    expect(props.onJump).toHaveBeenCalledTimes(1);
    expect(props.onJump).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-9' }), 'рек');
  });

  it('Enter переходит к активному совпадению, а Esc закрывает панель', async () => {
    chatApi.searchChatMessages.mockResolvedValue({
      query: 'счёт',
      total: 1,
      items: [message({ id: 'msg-3', text: 'Счёт готов' })],
    });

    const props = renderPanel();
    typeQuery('счёт');
    await screen.findByText('Найдено 1');

    const input = screen.getByLabelText('Текст для поиска по чату');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onJump).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-3' }), 'счёт');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('пустой результат показывает подсказку вместо списка', async () => {
    chatApi.searchChatMessages.mockResolvedValue({ query: 'ипотека', total: 0, items: [] });

    renderPanel();
    typeQuery('ипотека');

    expect(await screen.findByText('Ничего не найдено')).toBeInTheDocument();
  });

  it('в админке пользуется админским адресом поиска', async () => {
    chatApi.searchAdminChatMessages.mockResolvedValue({
      query: 'клиент',
      total: 1,
      items: [message({ id: 'msg-4', text: 'Новый клиент добавлен' })],
    });

    renderPanel({ scope: 'admin' });
    typeQuery('клиент');

    await waitFor(() =>
      expect(chatApi.searchAdminChatMessages).toHaveBeenCalledWith('room-1', 'клиент', { limit: 30 }),
    );
    expect(chatApi.searchChatMessages).not.toHaveBeenCalled();
    expect(await screen.findByText('11.12.2026, 09:00')).toBeVisible();
  });

  it('совпадение по названию файла видно в карточке', async () => {
    chatApi.searchChatMessages.mockResolvedValue({
      query: 'кирикова',
      total: 1,
      items: [
        message({
          id: 'msg-5',
          text: '',
          attachment_filename: 'Реквизиты_Кирикова_С.А.pdf',
        }),
      ],
    });

    renderPanel();
    typeQuery('кирикова');

    expect(await screen.findByRole('button', { name: /Кирикова_С\.А\.pdf/ })).toBeInTheDocument();
  });
});
