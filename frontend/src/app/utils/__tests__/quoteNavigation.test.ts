import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findMessageElement, highlightQuotedFragment, revealQuotedMessage } from '../quoteNavigation';

class FakeHighlight {
  ranges: Range[];

  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

const registry = new Map<string, FakeHighlight>();

function buildChat(): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = `
    <div data-chat-message="msg-1" data-chat-message-author="Сотрудник">
      <div><p data-chat-message-text>Подскажите, какой документ нужен по делу?</p></div>
    </div>
    <div data-chat-message="msg-2" data-chat-message-author="Партнёр">
      <div><p data-chat-message-text>Договор отправлен</p></div>
    </div>
  `;
  return container;
}

beforeEach(() => {
  registry.clear();
  vi.stubGlobal('CSS', { highlights: registry });
  vi.stubGlobal('Highlight', FakeHighlight);
  Element.prototype.scrollTo = vi.fn();
});

describe('quote navigation', () => {
  it('находит сообщение по id', () => {
    const chat = buildChat();
    expect(findMessageElement(chat, 'msg-2')?.dataset.chatMessageAuthor).toBe('Партнёр');
    expect(findMessageElement(chat, 'msg-9')).toBeNull();
  });

  it('подсвечивает ровно выделенный фрагмент по смещениям', () => {
    const chat = buildChat();
    const message = findMessageElement(chat, 'msg-1')!;
    const start = 'Подскажите, '.length;

    expect(highlightQuotedFragment(message, { start, end: start + 'какой документ'.length })).toBe(true);
    expect(registry.get('chat-quote')?.ranges[0].toString()).toBe('какой документ');
  });

  it('если смещения не подошли, находит фрагмент по тексту', () => {
    const chat = buildChat();
    const message = findMessageElement(chat, 'msg-2')!;

    expect(highlightQuotedFragment(message, { start: null, end: null, text: 'отправлен' })).toBe(true);
    expect(registry.get('chat-quote')?.ranges[0].toString()).toBe('отправлен');
  });

  it('не подсвечивает текст, которого в сообщении нет', () => {
    const chat = buildChat();
    const message = findMessageElement(chat, 'msg-2')!;

    expect(highlightQuotedFragment(message, { text: 'выписка ЕГРН' })).toBe(false);
    expect(registry.size).toBe(0);
  });

  it('переход к неизвестному сообщению ничего не ломает', () => {
    const chat = buildChat();
    expect(revealQuotedMessage(chat, 'msg-9', { start: 0, end: 3 })).toBe(false);
    expect(revealQuotedMessage(chat, 'msg-1', { start: 0, end: 10 })).toBe(true);
  });

  it('после правки сообщения находит фрагмент по тексту, а не по старым смещениям', () => {
    const chat = document.createElement('div');
    chat.innerHTML = `
      <div data-chat-message="msg-4">
        <p data-chat-message-text>Текст переписали вручную</p>
      </div>
    `;
    const message = findMessageElement(chat, 'msg-4')!;

    // Смещения от старой версии сообщения указывают на «Текст п».
    expect(highlightQuotedFragment(message, { start: 0, end: 8, text: 'переписали' })).toBe(true);
    expect(registry.get('chat-quote')?.ranges[0].toString()).toBe('переписали');
  });

  it('считает эмодзи-картинку по её подписи: подсветка не съезжает', () => {
    const chat = document.createElement('div');
    chat.innerHTML = `
      <div data-chat-message="msg-3">
        <p data-chat-message-text>Готово <img alt=":fire:" /> по делу</p>
      </div>
    `;
    const message = findMessageElement(chat, 'msg-3')!;
    // «Готово :fire: » — 14 символов в UTF-16, дальше идёт «по делу».
    expect(highlightQuotedFragment(message, { start: 14, end: 21 })).toBe(true);
    expect(registry.get('chat-quote')?.ranges[0].toString()).toContain('по делу');
  });
});
