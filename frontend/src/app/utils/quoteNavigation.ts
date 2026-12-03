/**
 * Переход по цитате: прокрутить чат к исходному сообщению и подсветить
 * именно тот фрагмент, на который отвечали.
 *
 * Подсветка идёт через CSS Custom Highlight API — разметку сообщения не
 * трогаем, поэтому React не узнаёт о выделении и ничего не перерисовывает.
 * Если браузер API не знает, переход всё равно работает, только без жёлтого
 * фона.
 */

const HIGHLIGHT_NAME = 'chat-quote';
const HIGHLIGHT_DURATION_MS = 2600;
const TEXT_SELECTOR = '[data-chat-message-text]';

interface TextEntry {
  /** Текстовый узел или картинка-эмодзи (её подпись считается текстом). */
  node: Node;
  length: number;
}

export interface QuoteFragmentHint {
  start?: number | null;
  end?: number | null;
  /** Текст фрагмента — запасной вариант, если смещения не подошли. */
  text?: string | null;
}

function messageSelector(messageId: string): string {
  return `[data-chat-message="${messageId.replace(/["\\]/g, '\\$&')}"]`;
}

export function findMessageElement(container: HTMLElement, messageId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(messageSelector(messageId));
}

export function scrollMessageIntoView(container: HTMLElement, element: HTMLElement): void {
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const top =
    container.scrollTop + (elementRect.top - containerRect.top) - container.clientHeight / 2 + elementRect.height / 2;
  container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

function entryText(entry: TextEntry): string {
  if (entry.node.nodeType === Node.TEXT_NODE) return (entry.node as Text).data;
  return (entry.node as HTMLImageElement).alt ?? '';
}

function collectEntries(root: HTMLElement): TextEntry[] {
  const entries: TextEntry[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node as Text).data;
      if (data.length > 0) entries.push({ node, length: data.length });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    if (element.tagName === 'IMG') {
      entries.push({ node: element, length: (element as HTMLImageElement).alt?.length ?? 0 });
      return;
    }
    element.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return entries;
}

function startPoint(entry: TextEntry): { node: Node; offset: number } {
  if (entry.node.nodeType === Node.TEXT_NODE) return { node: entry.node, offset: 0 };
  const image = entry.node as HTMLImageElement;
  const parent = image.parentNode;
  if (!parent) return { node: image, offset: 0 };
  return { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, image) };
}

function endPoint(entry: TextEntry): { node: Node; offset: number } {
  if (entry.node.nodeType === Node.TEXT_NODE) return { node: entry.node, offset: (entry.node as Text).data.length };
  const image = entry.node as HTMLImageElement;
  const parent = image.parentNode;
  if (!parent) return { node: image, offset: 0 };
  return { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, image) + 1 };
}

function boundaryAt(entries: TextEntry[], offset: number): { node: Node; offset: number } | null {
  let consumed = 0;
  for (const entry of entries) {
    if (offset < consumed) return null;
    if (offset === consumed) return startPoint(entry);
    const next = consumed + entry.length;
    if (offset < next) {
      // Внутрь картинки-эмодзи не попасть: прижимаемся к её началу.
      if (entry.node.nodeType === Node.TEXT_NODE) return { node: entry.node, offset: offset - consumed };
      return startPoint(entry);
    }
    if (offset === next) return endPoint(entry);
    consumed = next;
  }
  return null;
}

function rangeFromOffsets(entries: TextEntry[], start: number, end: number): Range | null {
  const from = boundaryAt(entries, start);
  const to = boundaryAt(entries, end);
  if (!from || !to) return null;
  const range = document.createRange();
  try {
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
  } catch {
    return null;
  }
  return range.collapsed ? null : range;
}

function rangeFromText(entries: TextEntry[], text: string): Range | null {
  const haystack = entries.map(entryText).join('');
  const index = haystack.indexOf(text);
  if (index < 0) return null;
  return rangeFromOffsets(entries, index, index + text.length);
}

let clearTimer: number | undefined;

/**
 * Подсветить фрагмент внутри сообщения.
 *
 * @returns `true`, если фрагмент найден и подсвечен.
 */
export function highlightQuotedFragment(element: HTMLElement, hint: QuoteFragmentHint): boolean {
  const textElement = element.querySelector<HTMLElement>(TEXT_SELECTOR) ?? element;
  const entries = collectEntries(textElement);
  if (entries.length === 0) return false;

  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

  let range: Range | null = null;
  if (typeof hint.start === 'number' && typeof hint.end === 'number' && hint.end > hint.start) {
    range = rangeFromOffsets(entries, hint.start, hint.end);
    // Текст в Битриксе могли отредактировать: смещения тогда указывают не туда.
    if (range && hint.text && normalize(range.toString()) !== normalize(hint.text)) {
      range = null;
    }
  }
  if (!range && hint.text) range = rangeFromText(entries, hint.text);
  if (!range) return false;

  const highlightRegistry = (
    CSS as unknown as { highlights?: Map<string, unknown> }
  ).highlights;
  const HighlightCtor = (
    globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
  ).Highlight;
  if (!highlightRegistry || !HighlightCtor) return false;

  highlightRegistry.set(HIGHLIGHT_NAME, new HighlightCtor(range));
  window.clearTimeout(clearTimer);
  clearTimer = window.setTimeout(() => highlightRegistry.delete(HIGHLIGHT_NAME), HIGHLIGHT_DURATION_MS);
  return true;
}

/** Найти сообщение, прокрутить к нему и подсветить фрагмент. */
export function revealQuotedMessage(
  container: HTMLElement,
  messageId: string,
  fragment: QuoteFragmentHint,
): boolean {
  const element = findMessageElement(container, messageId);
  if (!element) return false;
  scrollMessageIntoView(container, element);
  highlightQuotedFragment(element, fragment);
  return true;
}
