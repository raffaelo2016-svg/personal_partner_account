import { describe, expect, it } from 'vitest';
import { getInitials } from './Avatar';

describe('getInitials', () => {
  it('берёт первые буквы имени и фамилии', () => {
    expect(getInitials('Ольга Ковалёва')).toBe('ОК');
  });

  it('берёт первые две буквы одного слова', () => {
    expect(getInitials('Самсонюк')).toBe('СА');
  });

  it('приводит к верхнему регистру и не зависит от лишних пробелов', () => {
    expect(getInitials('  иван   петров ')).toBe('ИП');
  });

  it('использует запасной текст, если имени нет', () => {
    expect(getInitials(null, 'partner@uritech.ru')).toBe('PA');
  });

  it('возвращает вопросительный знак для пустых данных', () => {
    expect(getInitials(null, null)).toBe('?');
  });
});
