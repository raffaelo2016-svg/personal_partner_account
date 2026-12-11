import { parseApiDate } from './formatDate';

/** Короче двух символов искать нечего: результатов будет слишком много. */
export const CHAT_SEARCH_MIN_LENGTH = 2;
/** Сколько совпадений забираем одной страницей. */
export const CHAT_SEARCH_PAGE_SIZE = 30;

export interface ChatSearchTextPart {
  text: string;
  match: boolean;
}

/**
 * Режет текст на обычные куски и совпадения с запросом без учёта регистра.
 *
 * Подсветка строится по тем же смещениям, что и в исходной строке, поэтому
 * если приведение к нижнему регистру меняет длину (редкие символы), куски
 * не режем вовсе — лучше без подсветки, чем со съехавшими границами.
 */
export function splitByMatches(text: string, query: string): ChatSearchTextPart[] {
  if (!text) return [];
  const term = query.trim();
  if (!term) return [{ text, match: false }];

  const haystack = text.toLowerCase();
  const needle = term.toLowerCase();
  if (haystack.length !== text.length || needle.length !== term.length) {
    return [{ text, match: false }];
  }

  const parts: ChatSearchTextPart[] = [];
  let from = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    if (index > from) parts.push({ text: text.slice(from, index), match: false });
    parts.push({ text: text.slice(index, index + needle.length), match: true });
    from = index + needle.length;
    index = haystack.indexOf(needle, from);
  }
  if (parts.length === 0) return [{ text, match: false }];
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}

/** Ключ дня в нужной таймзоне: одинаковый ключ — один и тот же день. */
function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date);
}

/** Подпись группы результатов: «Сегодня», «Вчера», «9 декабря». */
export function formatSearchDayLabel(
  isoString: string,
  timeZone: string,
  now: Date = new Date(),
): string {
  const date = parseApiDate(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const key = dayKey(date, timeZone);
  const todayKey = dayKey(now, timeZone);
  if (key === todayKey) return 'Сегодня';

  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (key === dayKey(yesterday, timeZone)) return 'Вчера';

  const sameYear = key.slice(0, 4) === todayKey.slice(0, 4);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone,
  });
}

export interface ChatSearchGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/**
 * Группирует результаты по дням, сохраняя серверный порядок «новые сверху».
 * Группы идут подряд: если совпадения вернулись из разных дней, получится
 * несколько групп, а не одна общая.
 */
export function groupSearchResults<T extends { created_at: string }>(
  items: T[],
  timeZone: string,
  now: Date = new Date(),
): ChatSearchGroup<T>[] {
  const groups: ChatSearchGroup<T>[] = [];
  for (const item of items) {
    const key = dayKey(parseApiDate(item.created_at), timeZone);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(item);
      continue;
    }
    groups.push({ key, label: formatSearchDayLabel(item.created_at, timeZone, now), items: [item] });
  }
  return groups;
}

/** Сколько страниц истории докручивать, чтобы дойти до найденного сообщения. */
export const CHAT_SEARCH_JUMP_MAX_PAGES = 25;
