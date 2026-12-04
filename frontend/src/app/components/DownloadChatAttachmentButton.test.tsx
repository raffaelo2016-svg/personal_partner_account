import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const chatApi = vi.hoisted(() => ({ downloadChatAttachment: vi.fn() }));
vi.mock('../api/chat', () => chatApi);

const sonner = vi.hoisted(() => ({ toast: { error: vi.fn() } }));
vi.mock('sonner', () => sonner);

import { DownloadChatAttachmentButton } from './DownloadChatAttachmentButton';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DownloadChatAttachmentButton', () => {
  it('скачивает файл партнёрским адресом по умолчанию', async () => {
    chatApi.downloadChatAttachment.mockResolvedValue(undefined);
    render(<DownloadChatAttachmentButton messageId="msg-1" filename="Акт.pdf" />);

    fireEvent.click(screen.getByRole('button', { name: 'Скачать: Акт.pdf' }));

    await waitFor(() => expect(chatApi.downloadChatAttachment).toHaveBeenCalledTimes(1));
    expect(chatApi.downloadChatAttachment).toHaveBeenCalledWith('msg-1', 'Акт.pdf', { admin: false });
    expect(sonner.toast.error).not.toHaveBeenCalled();
  });

  it('в админском чате использует админский адрес', async () => {
    chatApi.downloadChatAttachment.mockResolvedValue(undefined);
    render(<DownloadChatAttachmentButton messageId="msg-2" filename="Ответ.pdf" admin />);

    fireEvent.click(screen.getByRole('button', { name: 'Скачать: Ответ.pdf' }));

    await waitFor(() => expect(chatApi.downloadChatAttachment).toHaveBeenCalledTimes(1));
    expect(chatApi.downloadChatAttachment).toHaveBeenCalledWith('msg-2', 'Ответ.pdf', { admin: true });
  });

  it('повторный клик во время загрузки не запускает вторую попытку', async () => {
    let finish!: () => void;
    chatApi.downloadChatAttachment.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<DownloadChatAttachmentButton messageId="msg-3" filename="Дело.zip" />);

    const button = screen.getByRole('button', { name: 'Скачать: Дело.zip' });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(chatApi.downloadChatAttachment).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();

    await act(async () => finish());
    await waitFor(() => expect(button).not.toBeDisabled());
  });

  it('при ошибке показывает сообщение и возвращает кнопку в строй', async () => {
    chatApi.downloadChatAttachment.mockRejectedValue(new Error('network'));
    render(<DownloadChatAttachmentButton messageId="msg-4" filename="Смета.docx" />);

    const button = screen.getByRole('button', { name: 'Скачать: Смета.docx' });
    fireEvent.click(button);

    await waitFor(() => expect(sonner.toast.error).toHaveBeenCalledTimes(1));
    expect(sonner.toast.error).toHaveBeenCalledWith(expect.stringContaining('Не удалось скачать файл'));
    expect(button).not.toBeDisabled();
  });
});
