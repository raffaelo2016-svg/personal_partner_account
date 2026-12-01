import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import UploadProgressBanner from '../UploadProgressBanner';

describe('UploadProgressBanner', () => {
  it('показывает имена и причины для неотправленных файлов', () => {
    render(
      <UploadProgressBanner
        phase="partial"
        total={3}
        done={0}
        percent={0}
        failedCount={2}
        failures={[
          { name: 'паспорт.pdf', reason: 'не отправился — проверьте связь' },
          { name: 'выписка.pdf', reason: 'такой формат не принимаем' },
        ]}
        onRetry={() => {}}
        onDismiss={() => {}}
      />,
    );

    expect(screen.getByText('Загружено 0 из 3')).toBeInTheDocument();
    const list = screen.getByRole('list');
    expect(list.textContent).toContain('паспорт.pdf');
    expect(list.textContent).toContain('такой формат не принимаем');
    expect(list.textContent).toContain('выписка.pdf');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Повторить', 'Скрыть']);
  });

  it('сворачивает длинный список в «и ещё N»', () => {
    render(
      <UploadProgressBanner
        phase="partial"
        total={5}
        done={0}
        percent={0}
        failedCount={5}
        failures={[1, 2, 3, 4, 5].map((n) => ({ name: `файл-${n}.pdf`, reason: 'не отправился' }))}
        onRetry={() => {}}
      />,
    );

    expect(screen.getByRole('list').textContent).toContain('файл-3.pdf');
    expect(screen.getByRole('list').textContent).not.toContain('файл-4.pdf');
    expect(screen.getByRole('list').textContent).toContain('и ещё 2');
  });
});
