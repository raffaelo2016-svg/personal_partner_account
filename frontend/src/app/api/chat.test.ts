import { describe, expect, it } from 'vitest';
import { chatAttachmentFormData } from './chat';

const file = () => new File(['%PDF-1.4'], 'dogovor.pdf', { type: 'application/pdf' });

describe('chatAttachmentFormData', () => {
  it('кладёт текст и файл в одно сообщение', () => {
    const formData = chatAttachmentFormData('Вот договор', file());
    expect(formData.get('text')).toBe('Вот договор');
    expect((formData.get('file') as File).name).toBe('dogovor.pdf');
    expect(formData.get('reply_message_id')).toBeNull();
  });

  it('добавляет ссылку на фрагмент и его границы', () => {
    const formData = chatAttachmentFormData('Вот договор', file(), {
      message_id: 'msg-1',
      snippet: 'нужен договор',
      selection_start: 12,
      selection_end: 25,
    });
    expect(formData.get('reply_message_id')).toBe('msg-1');
    expect(formData.get('reply_snippet')).toBe('нужен договор');
    expect(formData.get('reply_selection_start')).toBe('12');
    expect(formData.get('reply_selection_end')).toBe('25');
  });

  it('не отправляет пустые границы, если подсветка не строится', () => {
    const formData = chatAttachmentFormData('Вот договор', file(), {
      message_id: 'msg-1',
      snippet: 'нужен договор',
      selection_start: null,
      selection_end: null,
    });
    expect(formData.get('reply_selection_start')).toBeNull();
    expect(formData.get('reply_selection_end')).toBeNull();
  });
});
