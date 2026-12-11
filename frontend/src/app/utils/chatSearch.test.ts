import { describe, expect, it } from 'vitest';

import { formatSearchDayLabel, groupSearchResults, splitByMatches } from './chatSearch';

describe('splitByMatches', () => {
  it('режет текст на совпадение и остатки без учёта регистра', () => {
    expect(splitByMatches('Все Реквизиты направила', 'рек')).toEqual([
      { text: 'Все ', match: false },
      { text: 'Рек', match: true },
      { text: 'визиты направила', match: false },
    ]);
  });

  it('находит все вхождения, а не только первое', () => {
    const parts = splitByMatches('Счёт и ещё счёт', 'счёт');
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(['Счёт', 'счёт']);
    expect(parts.map((part) => part.text).join('')).toBe('Счёт и ещё счёт');
  });

  it('без запроса отдаёт текст одним куском', () => {
    expect(splitByMatches('Привет', '   ')).toEqual([{ text: 'Привет', match: false }]);
  });

  it('пустой текст — пустой список', () => {
    expect(splitByMatches('', 'рек')).toEqual([]);
  });

  it('запрос в конце строки не теряет хвост', () => {
    expect(splitByMatches('Договор рек', 'рек')).toEqual([
      { text: 'Договор ', match: false },
      { text: 'рек', match: true },
    ]);
  });
});

describe('formatSearchDayLabel', () => {
  const now = new Date('2026-12-11T12:00:00Z');

  it('сегодняшнюю дату называет «Сегодня»', () => {
    expect(formatSearchDayLabel('2026-12-11T06:00:00', 'Europe/Moscow', now)).toBe('Сегодня');
  });

  it('вчерашнюю дату называет «Вчера»', () => {
    expect(formatSearchDayLabel('2026-12-10T06:00:00', 'Europe/Moscow', now)).toBe('Вчера');
  });

  it('старую дату подписывает числом и месяцем', () => {
    expect(formatSearchDayLabel('2026-12-09T06:00:00', 'Europe/Moscow', now)).toBe('9 декабря');
  });

  it('для другого года добавляет год', () => {
    expect(formatSearchDayLabel('2025-12-09T06:00:00', 'Europe/Moscow', now)).toContain('2025');
  });
});

describe('groupSearchResults', () => {
  const now = new Date('2026-12-11T12:00:00Z');

  it('группирует подряд и сохраняет порядок «новые сверху»', () => {
    const groups = groupSearchResults(
      [
        { id: '1', created_at: '2026-12-11T07:00:00' },
        { id: '2', created_at: '2026-12-11T06:00:00' },
        { id: '3', created_at: '2026-12-09T06:00:00' },
      ],
      'Europe/Moscow',
      now,
    );

    expect(groups.map((group) => group.label)).toEqual(['Сегодня', '9 декабря']);
    expect(groups[0].items.map((item) => item.id)).toEqual(['1', '2']);
    expect(groups[1].items.map((item) => item.id)).toEqual(['3']);
  });

  it('пустой список — пустые группы', () => {
    expect(groupSearchResults([], 'Europe/Moscow', now)).toEqual([]);
  });
});
