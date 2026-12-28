import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import apiClient from '../api/client';
import ClientDetails from './ClientDetails';
import TasksList from './TasksList';

const created_at = '2026-12-10T10:00:00Z';
const client = {
  id: 'c1', full_name: 'Тестовый клиент', type: 'in_court', case_number: 'А01-1/2026',
  status: 'documents_collection', created_at, updated_at: created_at,
};
const task = {
  id: 't1', title: 'Передать документы', assigned_to: 'uritech', status: 'pending', priority: 'high',
  bitrix_sync_status: 'failed', bitrix_sync_error_code: 'TIMEOUT', created_at,
};
const tasks = {
  items: [task, { ...task, id: 't2', title: 'Проверить дело', origin: 'bitrix_gateway' }],
  total: 2, page: 1, pages: 1,
};

function renderPartner(path: string, files: unknown[] = []) {
  const responses: Record<string, unknown> = {
    '/clients/c1': client, '/clients': { items: [client] },
    '/tasks': tasks, '/tasks/stats': {}, '/tasks/client-files/c1': [],
  };
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => ({ data: url === '/files' ? [...files] : responses[url] }));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/dashboard/clients/:id" element={<ClientDetails />} />
          <Route path="/dashboard/tasks" element={<TasksList />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function expectNoSyncControls() {
  expect(document.body).not.toHaveTextContent(/битрикс|bitrix|синхронизац|Сначала должна быть передана|CRM/i);
  expect(screen.queryByRole('button', { name: /Повторить/ })).toBeNull();
  expect(screen.queryAllByTitle(/битрикс|bitrix|синхронизац/i)).toHaveLength(0);
}

afterEach(() => { vi.restoreAllMocks(); });

it('shows the uploaded file and task history even when the client has no external deal', async () => {
  const file = {
    file_id: 'f1', filename: 'Агент.docx', document_type: 'other', size: 14000, url: '/example.docx',
    mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bitrix_sync_status: 'pending', bitrix_sync_error_code: 'CLIENT_NOT_SYNCED',
  };
  const files: unknown[] = [{ ...file, file_id: 'f2', filename: 'Копия.docx', bitrix_sync_status: 'synced', bitrix_disk_file_id: '1' }];
  const upload = vi.spyOn(apiClient, 'post').mockImplementation(async () => {
    files.push(file);
    return { data: file };
  });
  const { container } = renderPartner('/dashboard/clients/c1', files);
  await screen.findByText('Копия.docx');
  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: { files: [new File(['test'], file.filename, { type: file.mime_type })] },
  });
  expect(await screen.findByText('Файл загружен')).toBeVisible();
  expect(upload).toHaveBeenCalledTimes(1);
  expect(await screen.findByText(file.filename)).toBeVisible();
  expect(screen.getByText(task.title)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Удалить документ Агент.docx' })).toBeDisabled();
  expectNoSyncControls();
  fireEvent.click(screen.getByRole('button', { name: 'Удалить документ Копия.docx' }));
  expect(await screen.findByText('Удалить документ?')).toBeVisible();
  expectNoSyncControls();
});

it('keeps the board and list free of sync controls for both task origins', async () => {
  renderPartner('/dashboard/tasks');
  expect(await screen.findByText('Проверить дело')).toBeVisible();
  expect(screen.getByText(task.title)).toBeVisible();
  expectNoSyncControls();
  fireEvent.click(screen.getByRole('button', { name: 'Список' }));
  expect(screen.getByText('Проверить дело')).toBeVisible();
  expect(screen.getByText(task.title)).toBeVisible();
  expectNoSyncControls();
});
