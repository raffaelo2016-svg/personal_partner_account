import { findMessageElement, scrollMessageIntoView } from './quoteNavigation';

/**
 * Переход к сообщению из результатов поиска: прокрутить чат, обвести
 * сообщение и подсветить найденное слово.
 *
 * Подсветка — через CSS Custom Highlight API, как и у цитат: разметку
 * сообщения не трогаем, React о выделении не узнаёт. Без API переход
 * всё равно работает, просто без жёлтого фона.
 */

const HIGHLIGHT_NAME = 'chat-search';
const HIGHLIGHT_DURATION_MS = 3600;
const TARGET_CLASS = 'chat-search-target';
const TARGET_DURATION_MS = 2600;
const TEXT_SELECTOR = '[data-chat-message-text]';

let clearHighlightTimer: number | undefined;
let clearTargetTimer: number | undefined;

function collectTextNodes(root: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node as Text).data.length > 0) nodes.push(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return nodes;
}

/** Все вхождения запроса в текстовые узлы — без учёта регистра. */
function buildRanges(root: HTMLElement, term: string): Range[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return [];

  const ranges: Range[] = [];
  for (const node of collectTextNodes(root)) {
    const text = node.data;
    const haystack = text.toLowerCase();
    // Приведение регистра изменило длину — смещения поедут, подсветку не рисуем.
    if (haystack.length !== text.length) continue;

    let from = 0;
    let index = haystack.indexOf(needle);
    while (index !== -1) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      ranges.push(range);
      from = index + needle.length;
      index = haystack.indexOf(needle, from);
    }
  }
  return ranges;
}

function flashMessage(element: HTMLElement): void {
  element.classList.add(TARGET_CLASS);
  window.clearTimeout(clearTargetTimer);
  clearTargetTimer = window.setTimeout(() => element.classList.remove(TARGET_CLASS), TARGET_DURATION_MS);
}

/**
 * Найти сообщение по id, прокрутить к нему и подсветить запрос.
 *
 * @returns `false`, если сообщение ещё не загружено в ленту.
 */
export function revealSearchMatch(container: HTMLElement, messageId: string, term: string): boolean {
  const message = findMessageElement(container, messageId);
  if (!message) return false;

  scrollMessageIntoView(container, message);
  const bubble = message.querySelector<HTMLElement>('.rounded-2xl') ?? message;
  flashMessage(bubble);

  const textRoot = message.querySelector<HTMLElement>(TEXT_SELECTOR) ?? bubble;
  const ranges = buildRanges(textRoot, term);
  const highlightRegistry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const HighlightCtor = (
    globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
  ).Highlight;

  if (ranges.length > 0 && highlightRegistry && HighlightCtor) {
    highlightRegistry.set(HIGHLIGHT_NAME, new HighlightCtor(...ranges));
    window.clearTimeout(clearHighlightTimer);
    clearHighlightTimer = window.setTimeout(
      () => highlightRegistry.delete(HIGHLIGHT_NAME),
      HIGHLIGHT_DURATION_MS,
    );
  }
  return true;
}
