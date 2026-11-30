import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import EmojiPicker from './EmojiPicker';

vi.mock('../hooks/useEmoji', () => ({
  useEmojiCatalog: () => ({
    data: [{ id: 'emoji-1', code: 'party', name: 'Праздник', url: '/emoji/party.png' }],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

afterEach(cleanup);

beforeEach(() => {
  localStorage.clear();
});

function openPicker() {
  fireEvent.click(screen.getByRole('button', { name: 'Вставить эмодзи' }));
  return screen.getByRole('dialog', { name: 'Выбор эмодзи' });
}

describe('EmojiPicker', () => {
  it('inserts a custom emoji as a :code: token and closes', () => {
    const onPick = vi.fn();
    render(<EmojiPicker onPick={onPick} />);
    openPicker();

    fireEvent.click(screen.getByRole('button', { name: 'Праздник' }));

    expect(onPick).toHaveBeenCalledWith(':party:');
    expect(screen.queryByRole('dialog', { name: 'Выбор эмодзи' })).not.toBeInTheDocument();
  });

  it('inserts a standard emoji as unicode and remembers it', () => {
    const onPick = vi.fn();
    render(<EmojiPicker onPick={onPick} />);
    openPicker();

    fireEvent.click(screen.getByRole('tab', { name: 'Эмодзи' }));
    fireEvent.click(screen.getByRole('button', { name: 'Палец вверх' }));

    expect(onPick).toHaveBeenCalledWith('👍');
    expect(localStorage.getItem('uritech.emoji.recent')).toContain('👍');
  });

  it('closes on Escape', () => {
    render(<EmojiPicker onPick={vi.fn()} />);
    openPicker();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Выбор эмодзи' })).not.toBeInTheDocument();
  });

  it('closes on an outside pointerdown and stays open on an inside click', () => {
    render(<EmojiPicker onPick={vi.fn()} />);
    openPicker();

    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Выбор эмодзи' }));
    expect(screen.getByRole('dialog', { name: 'Выбор эмодзи' })).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Выбор эмодзи' })).not.toBeInTheDocument();
  });

  it('filters the standard set by search', () => {
    render(<EmojiPicker onPick={vi.fn()} />);
    openPicker();
    fireEvent.click(screen.getByRole('tab', { name: 'Эмодзи' }));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Поиск эмодзи' }), {
      target: { value: 'документ' },
    });

    expect(screen.getByRole('button', { name: 'Документ' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Палец вверх' })).not.toBeInTheDocument();
  });
});
