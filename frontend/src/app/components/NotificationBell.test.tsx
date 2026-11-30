import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { NotificationData } from '../api/notifications';

const notificationsApi = vi.hoisted(() => ({
  fetchUnreadCount: vi.fn(),
  fetchNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));

vi.mock('../api/notifications', () => notificationsApi);

import NotificationBell from './NotificationBell';

const chatNotification: NotificationData = {
  id: 'notification-1',
  user_id: 'admin-1',
  type: 'chat_message',
  title: 'Новое сообщение от Альфа',
  message: 'Здравствуйте, подскажите по делу',
  is_read: false,
  link: '/admin/chat?room=room-b',
  created_at: '2026-01-02T10:00:00Z',
};

function renderBell() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <>
            <NotificationBell />
            <div>Главная</div>
          </>
        ),
      },
      { path: '/admin/chat', element: <div>Чат админа</div> },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  notificationsApi.fetchUnreadCount.mockResolvedValue(1);
  notificationsApi.fetchNotifications.mockResolvedValue({
    items: [chatNotification],
    total: 1,
    page: 1,
    pages: 1,
    page_size: 20,
  });
  notificationsApi.markNotificationRead.mockResolvedValue({ ...chatNotification, is_read: true });
});

afterEach(cleanup);

describe('NotificationBell: chat notification link', () => {
  it('navigates inside the SPA to /admin/chat?room=<id> and marks the notification read', async () => {
    const router = renderBell();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Уведомления, непрочитанных: 1' }),
    );
    fireEvent.click(await screen.findByText('Новое сообщение от Альфа'));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/admin/chat');
    });
    expect(router.state.location.search).toBe('?room=room-b');
    expect(await screen.findByText('Чат админа')).toBeInTheDocument();
    expect(notificationsApi.markNotificationRead).toHaveBeenCalledWith(
      'notification-1',
      expect.anything(),
    );
  });
});
