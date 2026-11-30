import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMOJI_CODE_PATTERN,
  RECENT_EMOJI_LIMIT,
  RECENT_EMOJI_STORAGE_KEY,
  codeFromName,
  insertAtCursor,
  readRecentEmoji,
  rememberRecentEmoji,
  validateEmojiFile,
} from '../emoji';

describe('codeFromName', () => {
  it('transliterates a Russian name', () => {
    expect(codeFromName('Документ для суда')).toBe('dokument_dlya_suda');
    expect(codeFromName('Ёлка')).toBe('elka');
  });

  it('keeps latin letters and digits, replaces the rest with underscores', () => {
    expect(codeFromName('Doc #1 (срочно)')).toBe('doc_1_srochno');
  });

  it('trims separators and limits the code to 32 characters', () => {
    expect(codeFromName('  Деньги  ')).toBe('dengi');
    expect(codeFromName('Очень длинное название эмодзи для чата').length).toBeLessThanOrEqual(32);
  });

  it('can return an empty string when there is nothing to transliterate', () => {
    expect(codeFromName('🙂')).toBe('');
  });
});

describe('insertAtCursor', () => {
  it('inserts in the middle and returns the caret after the token', () => {
    expect(insertAtCursor('Привет мир', ':wave:', 6, 6)).toEqual({
      text: 'Привет:wave: мир',
      caret: 12,
    });
  });

  it('replaces a selected range', () => {
    expect(insertAtCursor('abc', 'X', 1, 2)).toEqual({ text: 'aXc', caret: 2 });
  });

  it('appends at the end when the caret is not provided', () => {
    // Эмодзи занимает две UTF-16 единицы — как и курсор в input.
    expect(insertAtCursor('текст', '🙂')).toEqual({ text: 'текст🙂', caret: 7 });
  });

  it('clamps positions outside the text', () => {
    expect(insertAtCursor('abc', '!', -5, 99)).toEqual({ text: '!', caret: 1 });
    expect(insertAtCursor('abc', '!', 2, 1)).toEqual({ text: 'ab!c', caret: 3 });
  });
});

describe('validateEmojiFile', () => {
  it('accepts PNG, WebP and GIF up to 512 KB', () => {
    expect(validateEmojiFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
    expect(validateEmojiFile(new File(['x'], 'a.webp', { type: 'image/webp' }))).toBeNull();
    expect(validateEmojiFile(new File(['x'], 'a.gif', { type: 'image/gif' }))).toBeNull();
  });

  it('rejects other formats and oversized files', () => {
    expect(validateEmojiFile(new File(['x'], 'a.svg', { type: 'image/svg+xml' }))).toBe('Подойдёт PNG, WebP или GIF.');
    expect(validateEmojiFile(new File([new Uint8Array(512 * 1024 + 1)], 'big.png', { type: 'image/png' }))).toBe(
      'Файл больше 512 КБ.',
    );
  });

  it('falls back to the extension when the browser reports no MIME type', () => {
    expect(validateEmojiFile(new File(['x'], 'a.png', { type: '' }))).toBeNull();
    expect(validateEmojiFile(new File(['x'], 'a.txt', { type: '' }))).toBe('Подойдёт PNG, WebP или GIF.');
  });
});

describe('EMOJI_CODE_PATTERN', () => {
  it('accepts backend codes and rejects invalid ones', () => {
    expect(EMOJI_CODE_PATTERN.test('doc')).toBe(true);
    expect(EMOJI_CODE_PATTERN.test('doc_1')).toBe(true);
    expect(EMOJI_CODE_PATTERN.test('Doc')).toBe(false);
    expect(EMOJI_CODE_PATTERN.test('a')).toBe(false);
    expect(EMOJI_CODE_PATTERN.test('док')).toBe(false);
  });
});

describe('recent emoji history', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores recent emoji without duplicates, newest first', () => {
    rememberRecentEmoji('🙂');
    rememberRecentEmoji('👍');
    rememberRecentEmoji('🙂');
    expect(readRecentEmoji()).toEqual(['🙂', '👍']);
  });

  it('limits the history length', () => {
    for (let index = 0; index < RECENT_EMOJI_LIMIT + 5; index += 1) {
      rememberRecentEmoji(String.fromCodePoint(0x1f600 + index));
    }
    expect(readRecentEmoji()).toHaveLength(RECENT_EMOJI_LIMIT);
  });

  it('ignores broken storage values', () => {
    localStorage.setItem(RECENT_EMOJI_STORAGE_KEY, 'not-json');
    expect(readRecentEmoji()).toEqual([]);
    localStorage.setItem(RECENT_EMOJI_STORAGE_KEY, JSON.stringify({ value: 1 }));
    expect(readRecentEmoji()).toEqual([]);
  });
});
