import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ChatReaction } from '../api/chat';
import ReactionBar from './ReactionBar';

vi.mock('../hooks/useEmoji', () => ({
  useEmojiCatalog: () => ({
    data: [{ id: 'emoji-1', code: 'party', name: 'Праздник', url: '/emoji/party.png' }],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

afterEach(cleanup);

const reactions: ChatReaction[] = [
  { emoji: '👍', count: 2, me: true },
  { emoji: '🎉', count: 1, me: false },
];

function openPopover() {
  fireEvent.click(screen.getByRole('button', { name: 'Добавить реакцию' }));
  return screen.getByRole('dialog', { name: 'Добавить реакцию' });
}

describe('ReactionBar', () => {
  it('renders chips with counts and highlights my reaction', () => {
    render(<ReactionBar reactions={reactions} onToggle={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Реакция Палец вверх, 2' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Реакция 🎉, 1' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('toggles a reaction by clicking its chip', () => {
    const onToggle = vi.fn();
    render(<ReactionBar reactions={reactions} onToggle={onToggle} />);

    fireEvent.click(screen.getByRole('button', { name: 'Реакция 🎉, 1' }));

    expect(onToggle).toHaveBeenCalledWith('🎉');
  });

  it('shows the quick set and toggles a quick reaction', () => {
    const onToggle = vi.fn();
    render(<ReactionBar reactions={[]} onToggle={onToggle} />);

    const dialog = openPopover();
    for (const label of ['Палец вверх', 'Готово', 'Спасибо', 'Сердце', 'Улыбка', 'Вопрос']) {
      expect(within(dialog).getByRole('button', { name: label })).toBeInTheDocument();
    }

    fireEvent.click(within(dialog).getByRole('button', { name: 'Сердце' }));

    expect(onToggle).toHaveBeenCalledWith('❤️');
    expect(screen.queryByRole('dialog', { name: 'Добавить реакцию' })).not.toBeInTheDocument();
  });

  it('opens the URITECH catalog and toggles a custom emoji as :code:', () => {
    const onToggle = vi.fn();
    render(<ReactionBar reactions={[]} onToggle={onToggle} />);

    const dialog = openPopover();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Эмодзи ЮРИТЕХ' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Праздник' }));

    expect(onToggle).toHaveBeenCalledWith(':party:');
  });

  it('renders a custom emoji chip as an image', () => {
    render(
      <ReactionBar
        reactions={[{ emoji: ':party:', count: 1, me: false }]}
        emojiByCode={new Map([['party', { code: 'party', name: 'Праздник', url: '/emoji/party.png' }]])}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByTitle('Праздник')).toHaveAttribute('src', '/emoji/party.png');
  });

  it('does not call onToggle when disabled', () => {
    const onToggle = vi.fn();
    render(<ReactionBar reactions={reactions} onToggle={onToggle} disabled />);

    fireEvent.click(screen.getByRole('button', { name: 'Реакция Палец вверх, 2' }));

    expect(onToggle).not.toHaveBeenCalled();
  });
});
