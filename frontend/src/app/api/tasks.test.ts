import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
}));

vi.mock('./client', () => ({
  default: {
    post: mocks.post,
    get: mocks.get,
    put: vi.fn(),
    delete: vi.fn(),
    defaults: { baseURL: 'https://finzadorovie.ru/api/v1' },
  },
}));

import { changeTaskStatus, downloadTaskFile, type TaskFileData } from './tasks';

describe('changeTaskStatus', () => {
  beforeEach(() => {
    mocks.post.mockReset();
    mocks.post.mockResolvedValue({ data: { id: 'task-1', status: 'rejected' } });
  });

  it('sends the partner action to POST /tasks/{id}/status with the reject reason', async () => {
    const result = await changeTaskStatus('task-1', {
      status: 'rejected',
      reject_reason: 'Не хватает документов',
    });

    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/tasks/task-1/status', {
      status: 'rejected',
      reject_reason: 'Не хватает документов',
    });
    expect(result).toMatchObject({ id: 'task-1', status: 'rejected' });
  });

  it('sends a status-only body for "in progress" and "done"', async () => {
    await changeTaskStatus('task-1', { status: 'in_progress' });
    await changeTaskStatus('task-1', { status: 'done' });

    expect(mocks.post).toHaveBeenNthCalledWith(1, '/tasks/task-1/status', { status: 'in_progress' });
    expect(mocks.post).toHaveBeenNthCalledWith(2, '/tasks/task-1/status', { status: 'done' });
  });
});

describe('downloadTaskFile', () => {
  const file: TaskFileData = {
    id: 'file-1',
    task_id: 'task-1',
    client_id: null,
    original_name: 'Заявление ПМ.pdf',
    size: 1024,
    mime_type: 'application/pdf',
    created_at: '2026-12-01T06:19:00Z',
    uploader_id: 'user-1',
    uploader_name: 'Филиппов М.В.',
    can_delete: false,
    download_url: '/api/v1/tasks/task-1/files/file-1/download',
  };

  let clickedDownload: string | null = null;

  beforeEach(() => {
    clickedDownload = null;
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: new Blob(['pdf'], { type: 'application/pdf' }) });
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownload = this.download;
    });
  });

  it('забирает файл через авторизованный клиент, а не по прямой ссылке', async () => {
    await downloadTaskFile(file);

    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith('/tasks/task-1/files/file-1/download', { responseType: 'blob' });
    expect(clickedDownload).toBe('Заявление ПМ.pdf');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });
});
