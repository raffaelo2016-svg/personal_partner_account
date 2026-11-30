import { describe, expect, it } from 'vitest';
import type { ChatReaction } from '../../api/chat';
import {
  QUICK_REACTIONS,
  applyReactionToggle,
  mergeWsReactions,
  reactionLabel,
} from '../reactions';

describe('applyReactionToggle', () => {
  it('adds a new reaction as mine', () => {
    expect(applyReactionToggle([], '👍')).toEqual([{ emoji: '👍', count: 1, me: true }]);
  });

  it('handles undefined and null as an empty list', () => {
    expect(applyReactionToggle(undefined, '👍')).toEqual([{ emoji: '👍', count: 1, me: true }]);
    expect(applyReactionToggle(null, '👍')).toEqual([{ emoji: '👍', count: 1, me: true }]);
  });

  it('adds my reaction to an existing one from someone else', () => {
    const current: ChatReaction[] = [{ emoji: '👍', count: 2, me: false }];
    expect(applyReactionToggle(current, '👍')).toEqual([{ emoji: '👍', count: 3, me: true }]);
  });

  it('removes my only reaction completely', () => {
    const current: ChatReaction[] = [{ emoji: '👍', count: 1, me: true }];
    expect(applyReactionToggle(current, '👍')).toEqual([]);
  });

  it('decrements a shared reaction and clears my flag', () => {
    const current: ChatReaction[] = [{ emoji: '👍', count: 3, me: true }];
    expect(applyReactionToggle(current, '👍')).toEqual([{ emoji: '👍', count: 2, me: false }]);
  });

  it('keeps other reactions and their order', () => {
    const current: ChatReaction[] = [
      { emoji: '👍', count: 2, me: false },
      { emoji: '❤️', count: 1, me: true },
    ];
    const next = applyReactionToggle(current, '👍');
    expect(next.map((reaction) => reaction.emoji)).toEqual(['👍', '❤️']);
    expect(next[1]).toEqual({ emoji: '❤️', count: 1, me: true });
  });

  it('does not mutate the input list', () => {
    const current: ChatReaction[] = [{ emoji: '👍', count: 2, me: false }];
    applyReactionToggle(current, '👍');
    expect(current).toEqual([{ emoji: '👍', count: 2, me: false }]);
  });
});

describe('mergeWsReactions', () => {
  it('derives my flag from local state, not from the actor-centric payload', () => {
    const local: ChatReaction[] = [{ emoji: '👍', count: 1, me: true }];
    const incoming: ChatReaction[] = [
      { emoji: '👍', count: 2, me: true },
      { emoji: '🎉', count: 1, me: true },
    ];

    expect(mergeWsReactions(local, incoming)).toEqual([
      { emoji: '👍', count: 2, me: true },
      { emoji: '🎉', count: 1, me: false },
    ]);
  });

  it('marks every incoming reaction as not mine when I have none', () => {
    const incoming: ChatReaction[] = [{ emoji: '👍', count: 1, me: true }];

    expect(mergeWsReactions(undefined, incoming)).toEqual([{ emoji: '👍', count: 1, me: false }]);
  });

  it('keeps my flag if the payload claims otherwise', () => {
    const local: ChatReaction[] = [{ emoji: '❤️', count: 2, me: true }];
    const incoming: ChatReaction[] = [{ emoji: '❤️', count: 3, me: false }];

    expect(mergeWsReactions(local, incoming)).toEqual([{ emoji: '❤️', count: 3, me: true }]);
  });

  it('takes counts from the server and drops reactions that disappeared', () => {
    const local: ChatReaction[] = [
      { emoji: '👍', count: 1, me: true },
      { emoji: '😊', count: 1, me: true },
    ];
    const incoming: ChatReaction[] = [{ emoji: '👍', count: 4, me: false }];

    expect(mergeWsReactions(local, incoming)).toEqual([{ emoji: '👍', count: 4, me: true }]);
  });
});

describe('quick reaction set', () => {
  it('matches the contract set', () => {
    expect(QUICK_REACTIONS.map((reaction) => reaction.emoji)).toEqual([
      '👍',
      '✅',
      '🙏',
      '❤️',
      '😊',
      '❓',
    ]);
  });

  it('labels quick reactions and falls back to the token', () => {
    expect(reactionLabel('👍')).toBe('Палец вверх');
    expect(reactionLabel(':party:')).toBe(':party:');
  });
});
