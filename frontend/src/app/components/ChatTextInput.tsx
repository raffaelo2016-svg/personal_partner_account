import type { RefObject } from 'react';

import { useAutoGrowTextarea } from '../hooks/useAutoGrowTextarea';

export interface ChatTextInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Отправка сообщения: Enter или кнопка формы. */
  onSend: () => void;
  inputRef: RefObject<HTMLTextAreaElement>;
  disabled?: boolean;
  placeholder?: string;
}

/**
 * Поле ввода сообщения чата.
 *
 * Многострочное, но отправляет по Enter — как в «Чатах задач».
 * Shift+Enter переносит строку, поле растёт до шести строк и дальше
 * прокручивается внутри себя.
 */
export default function ChatTextInput({
  value,
  onChange,
  onSend,
  inputRef,
  disabled = false,
  placeholder = 'Введите сообщение...',
}: ChatTextInputProps) {
  useAutoGrowTextarea(inputRef, value);

  return (
    <textarea
      ref={inputRef}
      rows={1}
      translate="no"
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.shiftKey) return;
        // Во время ввода через IME Enter подтверждает иероглиф, а не отправляет.
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        onSend();
      }}
      aria-label="Сообщение"
      className="max-h-[168px] min-h-[46px] flex-1 resize-none overflow-y-auto rounded-lg border border-gray-300 px-4 py-3 leading-6 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
    />
  );
}
