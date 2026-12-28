import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const clientsHooks = vi.hoisted(() => ({
  useInfiniteAdminClients: vi.fn(),
  useArbitrationManagers: vi.fn(),
  useMe: vi.fn(),
  useClientVerificationSummary: vi.fn(),
  useSetClientVerification: vi.fn(),
}));

vi.mock('../hooks/useClients', () => ({
  useInfiniteAdminClients: clientsHooks.useInfiniteAdminClients,
}));
vi.mock('../hooks/useArbitrationManagers', () => ({
  useArbitrationManagers: clientsHooks.useArbitrationManagers,
}));
vi.mock('../hooks/useAuth', () => ({
  useMe: clientsHooks.useMe,
}));
vi.mock('../hooks/useClientVerifications', () => ({
  useClientVerificationSummary: clientsHooks.useClientVerificationSummary,
  useSetClientVerification: clientsHooks.useSetClientVerification,
}));
vi.mock('../api/clients', () => ({
  exportAdminClients: vi.fn(),
}));

import AdminClients from './AdminClients';

const latestClientsFilters = () => {
  const calls = clientsHooks.useInfiniteAdminClients.mock.calls;
  return calls[calls.length - 1]?.[0] as Record<string, unknown>;
};
const latestSummaryFilters = () => {
  const calls = clientsHooks.useClientVerificationSummary.mock.calls;
  return calls[calls.length - 1]?.[0] as Record<string, unknown>;
};

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/admin/clients']}>
      <Routes>
        <Route path="/admin/clients" element={<AdminClients />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  clientsHooks.useInfiniteAdminClients.mockReturnValue({
    data: { pages: [{ items: [], total: 0 }] },
    isLoading: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  });
  clientsHooks.useArbitrationManagers.mockReturnValue({ data: [] });
  clientsHooks.useMe.mockReturnValue({ data: { role: 'super_admin' } });
  clientsHooks.useClientVerificationSummary.mockReturnValue({
    data: { total: 0, checked: 0, unchecked: 0 },
  });
  clientsHooks.useSetClientVerification.mockReturnValue({ mutate: vi.fn(), isPending: false });
});

afterEach(cleanup);

describe('AdminClients: фильтр «Кто готовит в суд»', () => {
  it('показывает «Готовит ЮРИТЕХ», учитывает его в сводке и сбрасывает вместе с остальными фильтрами', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Завершённые' }));
    await waitFor(() => expect(latestClientsFilters().category).toBe('completed'));

    fireEvent.click(screen.getByRole('button', { name: 'Фильтры' }));
    const trigger = document.getElementById('preparation-filter');
    expect(trigger).not.toBeNull();
    expect(screen.getByText('Кто готовит в суд')).toBeInTheDocument();

    fireEvent.click(trigger!);
    fireEvent.click(screen.getByRole('button', { name: 'Готовит ЮРИТЕХ' }));

    await waitFor(() => {
      expect(latestClientsFilters()).toMatchObject({
        document_preparation_mode: 'uritech',
        // Для подготовки ещё не завершённое дело: уходим из «Завершённых».
        category: 'active',
      });
      expect(latestSummaryFilters().document_preparation_mode).toBe('uritech');
    });
    expect(document.getElementById('preparation-filter')).toHaveTextContent('Готовит ЮРИТЕХ');
    expect(screen.getByText('Активных фильтров: 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Сбросить все' }));

    await waitFor(() => {
      expect(latestClientsFilters().document_preparation_mode).toBeUndefined();
      expect(latestSummaryFilters().document_preparation_mode).toBeUndefined();
    });
    expect(document.getElementById('preparation-filter')).toHaveTextContent('Все');
  });
});
