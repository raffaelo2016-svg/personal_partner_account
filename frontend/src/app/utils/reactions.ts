/**
 * Реакции на сообщения чата: быстрый набор и чистое локальное переключение.
 * Сервер остаётся источником истины — результат запроса и WS-событие
 * перезаписывают оптимистичное состояние.
 */
import type { ChatReaction } from '../api/chat';

export interface QuickReaction {
  emoji: string;
  label: string;
}

/** Быстрый набор из контракта: 👍 ✅ 🙏 ❤️ 😊 ❓. */
export const QUICK_REACTIONS: readonly QuickReaction[] = [
  { emoji: '👍', label: 'Палец вверх' },
  { emoji: '✅', label: 'Готово' },
  { emoji: '🙏', label: 'Спасибо' },
  { emoji: '❤️', label: 'Сердце' },
  { emoji: '😊', label: 'Улыбка' },
  { emoji: '❓', label: 'Вопрос' },
];

/** Человекочитаемое имя для aria-label: из быстрого набора или сам токен. */
export function reactionLabel(emoji: string): string {
  return QUICK_REACTIONS.find((reaction) => reaction.emoji === emoji)?.label ?? emoji;
}

/**
 * Слияние реакции из WS-рассылки.
 *
 * Бэкенд собирает сводку один раз — глазами автора действия — и рассылает
 * один и тот же payload всем участникам комнаты, поэтому полю `me` из
 * события доверять нельзя: у получателя оно означает чужую реакцию.
 * «Мои» реакции берём из локального состояния: снять чужую реакцию нельзя,
 * так что локальный флаг не устаревает. Количество всегда серверное.
 */
export function mergeWsReactions(
  local: readonly ChatReaction[] | null | undefined,
  incoming: readonly ChatReaction[],
): ChatReaction[] {
  const mine = new Set(
    (local ?? []).filter((reaction) => reaction.me).map((reaction) => reaction.emoji),
  );
  return incoming.map((reaction) => {
    const isMine = mine.has(reaction.emoji);
    return reaction.me === isMine ? reaction : { ...reaction, me: isMine };
  });
}

/**
 * Локально переключает реакцию, повторяя правила сервера:
 * нет реакции — добавить, своя стоит — снять, чужая стоит — добавить свою.
 */
export function applyReactionToggle(
  reactions: readonly ChatReaction[] | null | undefined,
  emoji: string,
): ChatReaction[] {
  const list = reactions ?? [];
  const index = list.findIndex((reaction) => reaction.emoji === emoji);

  if (index === -1) {
    return [...list, { emoji, count: 1, me: true }];
  }

  const current = list[index];
  if (current.me) {
    if (current.count <= 1) return list.filter((_, itemIndex) => itemIndex !== index);
    return list.map((reaction, itemIndex) =>
      itemIndex === index ? { ...reaction, count: reaction.count - 1, me: false } : reaction,
    );
  }

  return list.map((reaction, itemIndex) =>
    itemIndex === index ? { ...reaction, count: reaction.count + 1, me: true } : reaction,
  );
}
