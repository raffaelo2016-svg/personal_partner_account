import { AxiosError } from 'axios';

export interface UploadFailureInfo {
  name: string;
  reason: string;
}

/**
 * Причина отказа простыми словами.
 *
 * Без этого партнёр видит только «файл не удалось загрузить» и жмёт «Повторить»
 * вслепую: непонятно, то ли связь оборвалась, то ли формат не подошёл.
 */
export function describeUploadError(error: unknown): string {
  const status = (error as AxiosError | undefined)?.response?.status;
  if (!status) return 'не отправился — проверьте связь и попробуйте ещё раз';
  if (status === 401 || status === 403) return 'нужно войти в кабинет заново';
  if (status === 413) return 'больше допустимого размера';
  if (status === 415) return 'такой формат не принимаем';
  if (status === 429) return 'слишком много загрузок подряд — подождите минуту';
  if (status >= 500) return 'сбой на сервере — повторите позже';
  return 'не отправился';
}

export function describeFailedUploads(
  failed: ReadonlyArray<{ item: { name: string }; error: unknown }>,
): UploadFailureInfo[] {
  return failed.map(({ item, error }) => ({ name: item.name, reason: describeUploadError(error) }));
}
