// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { decodeChatText, renderChatText, splitChatText, type ChatEmoji } from '../chatText';

const party: ChatEmoji = {
  code: 'party',
  name: 'Праздник',
  url: 'https://cdn.example.test/party.png',
};
const doc: ChatEmoji = { code: 'doc', name: 'Документ', url: 'https://cdn.example.test/doc.png' };

const catalog = new Map<string, ChatEmoji>([
  [party.code, party],
  [doc.code, doc],
]);

function render(text: string) {
  return renderToStaticMarkup(<p>{renderChatText(text, catalog)}</p>);
}

describe('splitChatText', () => {
  it('splits a known code into text and emoji parts', () => {
    expect(splitChatText('Готово :party:!', catalog)).toEqual([
      { kind: 'text', value: 'Готово ' },
      { kind: 'emoji', code: 'party', name: 'Праздник', url: party.url },
      { kind: 'text', value: '!' },
    ]);
  });

  it('keeps an unknown code as one literal text part', () => {
    expect(splitChatText(':unknown:', catalog)).toEqual([{ kind: 'text', value: ':unknown:' }]);
  });

  it('handles adjacent tokens and a trailing unknown code', () => {
    expect(splitChatText(':party::doc: :nope:', catalog)).toEqual([
      { kind: 'emoji', code: 'party', name: 'Праздник', url: party.url },
      { kind: 'emoji', code: 'doc', name: 'Документ', url: doc.url },
      { kind: 'text', value: ' :nope:' },
    ]);
  });

  it('returns plain text without a catalog or with an empty catalog', () => {
    expect(splitChatText('Привет :party:', undefined)).toEqual([{ kind: 'text', value: 'Привет :party:' }]);
    expect(splitChatText('Привет :party:', new Map())).toEqual([{ kind: 'text', value: 'Привет :party:' }]);
  });

  it('does not treat short, long or uppercase tokens as emoji', () => {
    const longCode = `:${'a'.repeat(33)}:`;
    expect(splitChatText(':a: :Party: ' + longCode, catalog)).toEqual([
      { kind: 'text', value: ':a: :Party: ' + longCode },
    ]);
  });

  it('preserves every character of the text', () => {
    const text = 'Первая строка\nвторая :party: строка';
    expect(splitChatText(text, catalog).map((part) => (part.kind === 'text' ? part.value : `:${part.code}:`)).join('')).toBe(text);
  });

  it('decodes escaped entities before splitting', () => {
    const decoded = decodeChatText('&quot;:party:&quot; &amp; :doc:');
    expect(decoded).toBe('":party:" & :doc:');
    expect(splitChatText(decoded, catalog).filter((part) => part.kind === 'emoji')).toHaveLength(2);
  });
});

describe('renderChatText', () => {
  it('renders a known code as an inline 22px image', () => {
    const markup = render('Готово :party:!');
    expect(markup).toContain('<img');
    expect(markup).toContain(`src="${party.url}"`);
    expect(markup).toContain('alt=":party:"');
    expect(markup).toContain('title="Праздник"');
    expect(markup).toContain('h-[22px]');
    expect(markup).toContain('w-[22px]');
    expect(markup).toContain('Готово ');
    expect(markup).toContain('!');
  });

  it('leaves unknown codes literal and produces no image', () => {
    const markup = render('Привет :unknown:');
    expect(markup).not.toContain('<img');
    expect(markup).toContain(':unknown:');
  });

  it('renders known codes and keeps unknown ones in the same message', () => {
    const markup = render(':party: и :unknown: и :doc:');
    expect(markup.match(/<img/g)).toHaveLength(2);
    expect(markup).toContain(':unknown:');
  });

  it('keeps escaped markup as text, never as HTML', () => {
    const markup = render('&lt;b&gt;:party:');
    expect(markup).toContain('&lt;b&gt;');
    expect(markup).not.toContain('<b>');
    expect(markup).toContain('<img');
  });

  it('returns null for empty text', () => {
    expect(renderChatText(null, catalog)).toBeNull();
    expect(renderChatText('', catalog)).toBeNull();
  });
});
