import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import ChatTextInput from './ChatTextInput';

function Harness({ onSend, initial = '' }: { onSend: () => void; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <ChatTextInput
      inputRef={{ current: null }}
      value={value}
      onChange={setValue}
      onSend={onSend}
    />
  );
}

afterEach(cleanup);

describe('ChatTextInput', () => {
  it('это многострочное поле, а не однострочный input', () => {
    render(<Harness onSend={vi.fn()} />);
    expect(screen.getByLabelText('Сообщение').tagName).toBe('TEXTAREA');
  });

  it('Enter отправляет сообщение', () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="Привет" />);

    fireEvent.keyDown(screen.getByLabelText('Сообщение'), { key: 'Enter' });

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('Shift+Enter не отправляет: обработчик оставляет перенос строке', () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="Первая" />);

    fireEvent.keyDown(screen.getByLabelText('Сообщение'), { key: 'Enter', shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('во время ввода через IME Enter не отправляет', () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="にほん" />);

    fireEvent.keyDown(screen.getByLabelText('Сообщение'), { key: 'Enter', isComposing: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('сохраняет перенос строки в значении', () => {
    render(<Harness onSend={vi.fn()} />);
    const field = screen.getByLabelText('Сообщение') as HTMLTextAreaElement;

    fireEvent.change(field, { target: { value: 'Первая строка\nВторая строка' } });

    expect(field.value).toBe('Первая строка\nВторая строка');
  });
});
