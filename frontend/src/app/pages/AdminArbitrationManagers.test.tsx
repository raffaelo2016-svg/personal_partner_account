import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';

const managersApi = vi.hoisted(() => ({
  fetchArbitrationManagers: vi.fn(),
  createArbitrationManager: vi.fn(),
  updateArbitrationManager: vi.fn(),
  deleteArbitrationManager: vi.fn(),
  restoreArbitrationManager: vi.fn(),
}));

vi.mock('../api/arbitrationManagers', () => managersApi);

import AdminArbitrationManagers from './AdminArbitrationManagers';
import { useAuthStore } from '../store/authStore';

const managers = [
  {
    id: 'manager-1',
    full_name: 'Петров Пётр Петрович',
    sro: 'СРО «ПроРешение»',
    phone: '+79005554433',
    email: 'petrov@example.ru',
    is_archived: false,
    clients_count: 2,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
  {
    id: 'manager-2',
    full_name: 'Сидоров Сидор Сидорович',
    sro: null,
    phone: null,
    email: null,
    is_archived: true,
    clients_count: 1,
    created_at: '2026-12-02T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z',
  },
];

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const router = createMemoryRouter(
    [
      { path: '/admin/arbitration-managers', element: <AdminArbitrationManagers /> },
      { path: '/admin', element: <div>Дашборд администратора</div> },
    ],
    { initialEntries: ['/admin/arbitration-managers'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function signIn(role: 'admin' | 'super_admin') {
  useAuthStore.setState({ user: { id: 'user-1', email: 'user@test.com', role } });
}

beforeEach(() => {
  vi.clearAllMocks();
  managersApi.fetchArbitrationManagers.mockImplementation(async (includeArchived: boolean) =>
    includeArchived ? managers : managers.filter((manager) => !manager.is_archived),
  );
  managersApi.deleteArbitrationManager.mockResolvedValue({
    id: 'manager-1',
    action: 'archived',
    clients_count: 2,
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null });
  vi.restoreAllMocks();
});

describe('AdminArbitrationManagers: доступ', () => {
  it('не пускает обычного администратора в справочник', async () => {
    signIn('admin');
    renderPage();

    expect(await screen.findByText('Дашборд администратора')).toBeInTheDocument();
    expect(managersApi.fetchArbitrationManagers).not.toHaveBeenCalled();
  });
});

describe('AdminArbitrationManagers: список', () => {
  it('показывает данные управляющих и пометку архива', async () => {
    signIn('super_admin');
    renderPage();

    expect(await screen.findByText('Петров Пётр Петрович')).toBeInTheDocument();
    expect(screen.getByText('СРО «ПроРешение»')).toBeInTheDocument();
    expect(screen.getByText('petrov@example.ru')).toBeInTheDocument();
    expect(screen.getByText('Клиентов:')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /Показать архив/i }));

    expect(await screen.findByText('Сидоров Сидор Сидорович')).toBeInTheDocument();
    expect(screen.getByText('В архиве')).toBeInTheDocument();
  });

  it('по умолчанию показывает только активных управляющих', async () => {
    signIn('super_admin');
    renderPage();

    await screen.findByText('Петров Пётр Петрович');
    expect(managersApi.fetchArbitrationManagers).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Сидоров Сидор Сидорович')).toBeNull();
  });
});

describe('AdminArbitrationManagers: удаление', () => {
  it('отправляет в архив управляющего с клиентами и показывает архив', async () => {
    signIn('super_admin');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();

    await screen.findByText('Петров Пётр Петрович');
    fireEvent.click(screen.getAllByRole('button', { name: /Удалить/i })[0]);

    await waitFor(() => expect(managersApi.deleteArbitrationManager).toHaveBeenCalledWith('manager-1'));
    // После архивации справочник перезапрашивается вместе с архивом.
    await waitFor(() => expect(managersApi.fetchArbitrationManagers).toHaveBeenCalledWith(true));
  });

  it('не удаляет без подтверждения', async () => {
    signIn('super_admin');
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();

    await screen.findByText('Петров Пётр Петрович');
    fireEvent.click(screen.getAllByRole('button', { name: /Удалить/i })[0]);

    expect(managersApi.deleteArbitrationManager).not.toHaveBeenCalled();
  });
});

describe('AdminArbitrationManagers: добавление', () => {
  it('сохраняет нового управляющего из формы', async () => {
    signIn('super_admin');
    managersApi.createArbitrationManager.mockResolvedValue({ ...managers[0], id: 'manager-3' });
    renderPage();

    await screen.findByText('Петров Пётр Петрович');
    fireEvent.click(screen.getByRole('button', { name: /Добавить управляющего/i }));

    fireEvent.change(screen.getByPlaceholderText('Иванов Иван Иванович'), {
      target: { value: '  Орлов Олег Олегович  ' },
    });
    fireEvent.change(screen.getByPlaceholderText('СРО «ПроРешение»'), {
      target: { value: 'СРО «Развитие»' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() =>
      expect(managersApi.createArbitrationManager).toHaveBeenCalledWith({
        full_name: 'Орлов Олег Олегович',
        sro: 'СРО «Развитие»',
        phone: '',
        email: '',
      }),
    );
  });

  it('не отправляет форму без ФИО', async () => {
    signIn('super_admin');
    renderPage();

    await screen.findByText('Петров Пётр Петрович');
    fireEvent.click(screen.getByRole('button', { name: /Добавить управляющего/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(managersApi.createArbitrationManager).not.toHaveBeenCalled();
  });
});
