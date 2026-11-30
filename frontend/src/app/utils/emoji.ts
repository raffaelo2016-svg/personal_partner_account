/**
 * Клиентские помощники для эмодзи:
 * - проверка файла до отправки (бэкенд всё равно проверяет магические байты);
 * - автогенерация кода из русского названия;
 * - вставка токена в позицию курсора;
 * - история недавних стандартных эмодзи в localStorage.
 */

export const EMOJI_MAX_FILE_SIZE_BYTES = 512 * 1024;
export const EMOJI_MAX_FILE_SIZE_LABEL = '512 КБ';
export const EMOJI_ALLOWED_MIME_TYPES = ['image/png', 'image/webp', 'image/gif'] as const;
export const EMOJI_CODE_PATTERN = /^[a-z0-9_]{2,32}$/;
export const EMOJI_NAME_MIN_LENGTH = 2;
export const EMOJI_NAME_MAX_LENGTH = 60;

export const RECENT_EMOJI_STORAGE_KEY = 'uritech.emoji.recent';
export const RECENT_EMOJI_LIMIT = 16;

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** «Документ для суда» → «dokument_dlya_suda». Может вернуть пустую строку. */
export function codeFromName(name: string): string {
  let transliterated = '';
  for (const char of name.toLowerCase()) {
    transliterated += TRANSLIT[char] ?? char;
  }
  return transliterated
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

/** Возвращает текст ошибки для файла или null, если файл подходит. */
export function validateEmojiFile(file: File): string | null {
  const mimeType = file.type.toLowerCase();
  const allowedByMime = (EMOJI_ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType);
  // Некоторые ОС не отдают MIME — тогда верим расширению, магические байты проверит сервер.
  const allowedByExtension = mimeType === '' && /\.(png|webp|gif)$/i.test(file.name);
  if (!allowedByMime && !allowedByExtension) {
    return 'Подойдёт PNG, WebP или GIF.';
  }
  if (file.size > EMOJI_MAX_FILE_SIZE_BYTES) {
    return `Файл больше ${EMOJI_MAX_FILE_SIZE_LABEL}.`;
  }
  if (file.size === 0) {
    return 'Файл пустой — выберите другое изображение.';
  }
  return null;
}

export interface InsertAtCursorResult {
  text: string;
  caret: number;
}

/** Вставляет строку между start и end, не выходя за границы текста. */
export function insertAtCursor(
  text: string,
  insert: string,
  start?: number | null,
  end?: number | null,
): InsertAtCursorResult {
  const from = Math.min(Math.max(start ?? text.length, 0), text.length);
  const to = Math.min(Math.max(end ?? from, from), text.length);
  return {
    text: `${text.slice(0, from)}${insert}${text.slice(to)}`,
    caret: from + insert.length,
  };
}

function readStorage(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJI_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === 'string').slice(0, RECENT_EMOJI_LIMIT);
  } catch {
    return [];
  }
}

export function readRecentEmoji(): string[] {
  return readStorage();
}

/** Добавляет эмодзи в начало истории и возвращает обновлённый список. */
export function rememberRecentEmoji(char: string): string[] {
  const next = [char, ...readStorage().filter((value) => value !== char)].slice(0, RECENT_EMOJI_LIMIT);
  try {
    localStorage.setItem(RECENT_EMOJI_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Приватный режим или переполненное хранилище — история просто не сохранится.
  }
  return next;
}
