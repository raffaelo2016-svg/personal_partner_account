import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { downloadChatAttachment } from '../api/chat';

interface DownloadChatAttachmentButtonProps {
  messageId: string;
  filename: string;
  /** Скачивать через админский адрес API. */
  admin?: boolean;
  className?: string;
  iconClassName?: string;
}

/**
 * Кнопка «Скачать» для файла из чата.
 *
 * Файл забирается через apiClient, поэтому уходит с токеном авторизации:
 * прямая ссылка на адрес API открылась бы в новой вкладке без токена и
 * получила бы 401. Сервер отдаёт файл с исходным именем.
 */
export function DownloadChatAttachmentButton({
  messageId,
  filename,
  admin = false,
  className = 'rounded-md p-1 text-gray-500 hover:text-blue-600',
  iconClassName = 'h-4 w-4',
}: DownloadChatAttachmentButtonProps) {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadChatAttachment(messageId, filename, { admin });
    } catch {
      toast.error('Не удалось скачать файл. Обновите страницу и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={busy}
      className={`${className} disabled:opacity-50`}
      title="Скачать"
      aria-label={`Скачать: ${filename}`}
    >
      {busy ? <Loader2 className={`${iconClassName} animate-spin`} /> : <Download className={iconClassName} />}
    </button>
  );
}
