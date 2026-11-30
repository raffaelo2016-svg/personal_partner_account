import { Fragment, type ReactNode } from 'react';

const entities: Record<string, string> = {
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};

// Older Bitrix messages were HTML-escaped before storage. Decode one layer
// and render the result as React text, never as HTML.
export function decodeChatText(text: string): string {
  return text.replace(/&(?:quot|#x27|#39|lt|gt|amp);/g, (entity) => entities[entity]);
}

/** Минимальные поля эмодзи, нужные рендереру (совместимо с EmojiItem). */
export interface ChatEmoji {
  code: string;
  name?: string | null;
  url: string;
}

export type ChatTextPart =
  | { kind: 'text'; value: string }
  | { kind: 'emoji'; code: string; name: string; url: string };

// Код эмодзи совпадает с форматом бэкенда: [a-z0-9_]{2,32}.
const EMOJI_TOKEN_PATTERN = /:([a-z0-9_]{2,32}):/g;

/** Режет текст на обычные фрагменты и известные из каталога эмодзи. */
export function splitChatText(
  text: string,
  emojiByCode?: ReadonlyMap<string, ChatEmoji> | null,
): ChatTextPart[] {
  if (!text) return [];
  if (!emojiByCode || emojiByCode.size === 0) return [{ kind: 'text', value: text }];

  const parts: ChatTextPart[] = [];
  let lastIndex = 0;
  const matcher = new RegExp(EMOJI_TOKEN_PATTERN.source, 'g');
  for (const match of text.matchAll(matcher)) {
    const emoji = emojiByCode.get(match[1]);
    // Неизвестный код остаётся обычным текстом и попадёт в следующий фрагмент.
    if (!emoji) continue;
    const index = match.index ?? 0;
    if (index > lastIndex) parts.push({ kind: 'text', value: text.slice(lastIndex, index) });
    parts.push({
      kind: 'emoji',
      code: emoji.code,
      name: emoji.name?.trim() || emoji.code,
      url: emoji.url,
    });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < text.length) parts.push({ kind: 'text', value: text.slice(lastIndex) });
  return parts;
}

const EMOJI_IMAGE_CLASS = 'inline-block h-[22px] w-[22px] align-[-4px] object-contain';

/**
 * Текст сообщения чата: сначала снимает один слой HTML-экранирования,
 * затем подставляет известные :code: как картинки 22×22.
 * Неизвестные коды остаются литералами, разметка не создаётся.
 */
export function renderChatText(
  text: string | null | undefined,
  emojiByCode?: ReadonlyMap<string, ChatEmoji> | null,
): ReactNode {
  if (!text) return null;
  const parts = splitChatText(decodeChatText(text), emojiByCode);
  return parts.map((part, index) =>
    part.kind === 'text' ? (
      <Fragment key={`text-${index}`}>{part.value}</Fragment>
    ) : (
      <img
        key={`emoji-${index}`}
        src={part.url}
        alt={`:${part.code}:`}
        title={part.name}
        draggable={false}
        className={EMOJI_IMAGE_CLASS}
      />
    ),
  );
}
