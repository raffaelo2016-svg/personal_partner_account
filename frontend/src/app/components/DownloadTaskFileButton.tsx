import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { downloadTaskFile, type TaskFileData } from '../api/tasks';

interface DownloadTaskFileButtonProps {
  file: TaskFileData;
  className?: string;
  iconClassName?: string;
  title?: string;
}

/**
 * Кнопка «Скачать» для файла задачи.
 *
 * Файл скачивается через apiClient, поэтому уходит с токеном авторизации.
 * Прямая ссылка <a href> на адрес API не подходит — браузер откроет её
 * без заголовка Authorization и получит 401 «Not authenticated».
 */
export function DownloadTaskFileButton({
  file,
  className = 'rounded-lg p-1.5 text-gray-400 hover:text-blue-600',
  iconClassName = 'h-4 w-4',
  title = 'Скачать',
}: DownloadTaskFileButtonProps) {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadTaskFile(file);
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
      title={title}
      aria-label={`${title}: ${file.original_name}`}
    >
      {busy ? <Loader2 className={`${iconClassName} animate-spin`} /> : <Download className={iconClassName} />}
    </button>
  );
}
