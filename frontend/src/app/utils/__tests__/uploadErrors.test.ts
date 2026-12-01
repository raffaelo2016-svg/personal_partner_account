import { describe, expect, it } from 'vitest';

import { describeFailedUploads, describeUploadError } from '../uploadErrors';

const axiosError = (status?: number) => ({
  isAxiosError: true,
  response: status === undefined ? undefined : { status, headers: {} },
});

describe('describeUploadError', () => {
  it('объясняет обрыв связи, когда ответа нет', () => {
    expect(describeUploadError(axiosError())).toContain('связь');
    expect(describeUploadError(new Error('Network Error'))).toContain('связь');
  });

  it('различает формат, размер и частые попытки', () => {
    expect(describeUploadError(axiosError(415))).toContain('формат');
    expect(describeUploadError(axiosError(413))).toContain('размер');
    expect(describeUploadError(axiosError(429))).toContain('подождите');
  });

  it('отдельно говорит про сбой сервера и про истёкший вход', () => {
    expect(describeUploadError(axiosError(500))).toContain('сервер');
    expect(describeUploadError(axiosError(503))).toContain('сервер');
    expect(describeUploadError(axiosError(401))).toContain('войти');
    expect(describeUploadError(axiosError(403))).toContain('войти');
  });
});

describe('describeFailedUploads', () => {
  it('сохраняет имена файлов и подставляет причину каждому', () => {
    const failures = describeFailedUploads([
      { item: { name: 'паспорт.pdf' }, error: axiosError(415) },
      { item: { name: 'выписка.pdf' }, error: axiosError() },
    ]);

    expect(failures).toHaveLength(2);
    expect(failures[0].name).toBe('паспорт.pdf');
    expect(failures[0].reason).toContain('формат');
    expect(failures[1].name).toBe('выписка.pdf');
    expect(failures[1].reason).toContain('связь');
  });
});
