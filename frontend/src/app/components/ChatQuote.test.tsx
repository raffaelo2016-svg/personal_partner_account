// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatQuoteBlock, QuoteComposerBar } from './ChatQuote';
import type { QuoteView } from '../utils/quote';

const quote: QuoteView = {
  messageId: 'msg-1',
  authorName: 'Сотрудник',
  snippet: 'какой документ',
  selectionStart: 10,
  selectionEnd: 24,
  deleted: false,
};

describe('ChatQuoteBlock', () => {
  it('показывает автора и фрагмент', () => {
    const markup = renderToStaticMarkup(<ChatQuoteBlock quote={quote} />);
    expect(markup).toContain('Сотрудник');
    expect(markup).toContain('какой документ');
  });

  it('снимает HTML-экранирование, но не создаёт разметку', () => {
    const markup = renderToStaticMarkup(
      <ChatQuoteBlock quote={{ ...quote, snippet: 'Указали &quot;льготный период&quot;' }} />,
    );
    expect(markup).toContain('Указали &quot;льготный период&quot;');
    expect(markup).not.toContain('&amp;quot;');
  });

  it('показывает файл, если цитируют документ', () => {
    const markup = renderToStaticMarkup(
      <ChatQuoteBlock quote={{ ...quote, snippet: null, attachmentFilename: 'dogovor.pdf' }} />,
    );
    expect(markup).toContain('dogovor.pdf');
  });

  it('помечает удалённый оригинал', () => {
    const markup = renderToStaticMarkup(
      <ChatQuoteBlock quote={{ ...quote, messageId: null, deleted: true }} />,
    );
    expect(markup).toContain('сообщение удалено');
    expect(markup).not.toContain('role="button"');
  });

  it('без текста и файла не рисует пустой фрагмент', () => {
    const markup = renderToStaticMarkup(<ChatQuoteBlock quote={{ ...quote, snippet: null }} />);
    expect(markup).toContain('Сотрудник');
    expect(markup).not.toContain('сообщение удалено');
  });
});

describe('QuoteComposerBar', () => {
  it('показывает, на что отвечаем, и умеет убрать цитату', () => {
    const markup = renderToStaticMarkup(
      <QuoteComposerBar quote={quote} onClear={() => {}} />,
    );
    expect(markup).toContain('какой документ');
    expect(markup).toContain('Убрать цитату');
  });
});
