import { describe, expect, it } from 'vitest';
import { quoteFromReply, toQuotePayload, type QuoteView } from '../quote';

const quote: QuoteView = {
  messageId: 'msg-1',
  authorName: 'Сотрудник',
  snippet: 'какой документ',
  selectionStart: 10,
  selectionEnd: 24,
  deleted: false,
};

describe('quote payload', () => {
  it('передаёт на сервер ссылку, фрагмент и смещения', () => {
    expect(toQuotePayload(quote)).toEqual({
      message_id: 'msg-1',
      snippet: 'какой документ',
      selection_start: 10,
      selection_end: 24,
    });
  });

  it('не отправляет пустую цитату', () => {
    expect(toQuotePayload(null)).toBeUndefined();
    expect(toQuotePayload({ ...quote, messageId: null })).toBeUndefined();
  });

  it('сохраняет null-смещения, когда их нет', () => {
    expect(toQuotePayload({ ...quote, selectionStart: null, selectionEnd: null })).toEqual({
      message_id: 'msg-1',
      snippet: 'какой документ',
      selection_start: null,
      selection_end: null,
    });
  });
});

describe('quote from reply', () => {
  it('переносит ответ API в форму для компонентов', () => {
    expect(
      quoteFromReply({
        message_id: 'msg-1',
        author_name: 'Сотрудник',
        snippet: 'Договор',
        selection_start: 0,
        selection_end: 7,
        attachment_filename: 'dogovor.pdf',
        deleted: false,
      }),
    ).toEqual({
      messageId: 'msg-1',
      authorName: 'Сотрудник',
      snippet: 'Договор',
      selectionStart: 0,
      selectionEnd: 7,
      attachmentFilename: 'dogovor.pdf',
      deleted: false,
    });
  });

  it('сообщение без цитаты не превращается в пустую плашку', () => {
    expect(quoteFromReply(null)).toBeNull();
    expect(quoteFromReply(undefined)).toBeNull();
  });

  it('удалённый оригинал читается, но помечен', () => {
    expect(quoteFromReply({ snippet: 'Договор', deleted: true })).toMatchObject({
      messageId: null,
      deleted: true,
      snippet: 'Договор',
    });
  });
});
