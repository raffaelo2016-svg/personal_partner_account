import { useLayoutEffect, type RefObject } from 'react';

/**
 * Высота многострочного поля ввода сообщения: одна строка, пока хватает,
 * и не выше шести строк. Дальше текст прокручивается внутри поля, чтобы
 * композер не съедал переписку.
 */
export const CHAT_INPUT_MAX_HEIGHT_PX = 168;

/**
 * Растягивает textarea по содержимому и сжимает обратно после отправки.
 *
 * Высота считается по `scrollHeight`: поле сначала сбрасывается в `auto`,
 * иначе браузер отдаёт высоту прошлого состояния и она только растёт.
 */
export function useAutoGrowTextarea(
  ref: RefObject<HTMLTextAreaElement>,
  value: string,
  maxHeight: number = CHAT_INPUT_MAX_HEIGHT_PX,
): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    element.style.height = 'auto';
    // В jsdom scrollHeight всегда 0 — не схлопываем поле в тестах.
    if (!element.scrollHeight) {
      element.style.height = '';
      return;
    }

    const border = element.offsetHeight - element.clientHeight;
    const height = Math.min(element.scrollHeight + border, maxHeight);
    element.style.height = `${height}px`;
    element.style.overflowY = element.scrollHeight + border > maxHeight ? 'auto' : 'hidden';
  }, [ref, value, maxHeight]);
}
