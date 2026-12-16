import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentBanner, JoinAgent } from './AgentProgram';
import { getProgram, hideProgramBanner, joinProgram } from '../api/agent';
import { useAuthStore } from '../store/authStore';

vi.mock('../api/agent', () => ({
  getProgram: vi.fn(), hideProgramBanner: vi.fn(), joinProgram: vi.fn(),
}));
beforeEach(() => {
  useAuthStore.setState({ user: { id: 'user1', role: 'partner', email: 'partner@example.test' } });
  vi.mocked(getProgram).mockResolvedValue({ news_id: 'post1', status: 'new', show_banner: true });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); useAuthStore.setState({ user: null }); });
function open() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={cache}><MemoryRouter><Routes>
    <Route path="/" element={<AgentBanner />} />
    <Route path="/dashboard/news/post1" element={<JoinAgent />} />
    <Route path="/agent" element={<p>Моя ссылка</p>} />
  </Routes></MemoryRouter></QueryClientProvider>);
}
it('показывает оба вознаграждения и учитывает первого клиента в обоих', async () => {
  open();
  const dialog = await screen.findByRole('dialog', { name: 'Приглашайте партнёров' });
  expect(dialog.textContent).toContain('10 000 ₽');
  expect(dialog.textContent).toContain('разово за партнёра, когда суд введёт процедуру банкротства для его первого клиента');
  expect(dialog.textContent).toContain('+ 1 000 ₽');
  expect(dialog.textContent).toContain('за каждого его клиента при введении процедуры банкротства, включая первого');
});
it('закрывается без постоянного отказа', async () => {
  open();
  fireEvent.click(await screen.findByLabelText('Закрыть'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(hideProgramBanner).not.toHaveBeenCalled();
});
it('сохраняет отказ, открывает условия и подключает только по отдельному нажатию', async () => {
  open();
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByText('Узнать условия'));
  const button = await screen.findByText('Стать агентом');
  expect(hideProgramBanner).toHaveBeenCalledTimes(1);
  expect(joinProgram).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByText('Моя ссылка');
  expect(joinProgram).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().user?.role).toBe('partner');
});
it('при ошибке сохранения не теряет выбор', async () => {
  vi.mocked(hideProgramBanner).mockRejectedValueOnce(new Error('offline'));
  open();
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByLabelText('Закрыть'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByLabelText('Закрыть'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(hideProgramBanner).toHaveBeenCalledTimes(2);
});
