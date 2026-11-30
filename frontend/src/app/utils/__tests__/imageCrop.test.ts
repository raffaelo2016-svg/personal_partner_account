import { describe, expect, it } from 'vitest';
import {
  AVATAR_MAX_BYTES,
  isAllowedAvatarType,
  validateAvatarFile,
} from '../imageCrop';

function makeFile(type: string, size: number): File {
  const file = new File(['avatar'], 'avatar', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('validateAvatarFile', () => {
  it('принимает JPEG, PNG и WebP', () => {
    expect(validateAvatarFile(makeFile('image/jpeg', 1024))).toBeNull();
    expect(validateAvatarFile(makeFile('image/png', 1024))).toBeNull();
    expect(validateAvatarFile(makeFile('image/webp', 1024))).toBeNull();
  });

  it('отклоняет другие типы файлов', () => {
    expect(validateAvatarFile(makeFile('image/gif', 1024))).toBe(
      'Можно загрузить JPEG, PNG или WebP',
    );
    expect(validateAvatarFile(makeFile('application/pdf', 1024))).not.toBeNull();
  });

  it('отклоняет файлы больше 5 МБ', () => {
    expect(validateAvatarFile(makeFile('image/jpeg', AVATAR_MAX_BYTES + 1))).toBe(
      'Файл больше 5 МБ',
    );
  });

  it('разрешает файл ровно 5 МБ', () => {
    expect(validateAvatarFile(makeFile('image/png', AVATAR_MAX_BYTES))).toBeNull();
  });

  it('isAllowedAvatarType проверяет только MIME-тип', () => {
    expect(isAllowedAvatarType(makeFile('image/webp', 1))).toBe(true);
    expect(isAllowedAvatarType(makeFile('text/plain', 1))).toBe(false);
  });
});
