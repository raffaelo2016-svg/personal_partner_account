import { describe, expect, it } from 'vitest';
import { clientFormSchema } from '../schemas/client';
import {
  ALLOWED_TRANSITIONS,
  BEFORE_COURT_STATUSES,
  CLIENT_STATUSES,
  COMPLETED_STATUSES,
  IN_COURT_STATUSES,
  LEGACY_PROGRESS_INDEX,
  STATUS_LABELS,
  getAllowedTransitions,
  getCategoryLabel,
  getStatusBadgeClass,
  getStatusDotClass,
  getStatusLabel,
  getStatusStage,
  type ClientStatus,
} from '../data/clientStatuses';

// ══════════════════════════════════════════════════════════
// 1. ZOD SCHEMA — clientFormSchema
// ══════════════════════════════════════════════════════════

describe('clientFormSchema', () => {
  it('accepts valid fullName', () => {
    expect(clientFormSchema.safeParse({ fullName: 'Иванов' }).success).toBe(true);
  });

  it('rejects empty fullName', () => {
    expect(clientFormSchema.safeParse({ fullName: '' }).success).toBe(false);
  });

  it('rejects missing fullName', () => {
    expect(clientFormSchema.safeParse({}).success).toBe(false);
  });

  it('accepts valid email', () => {
    expect(clientFormSchema.safeParse({ fullName: 'X', email: 'a@b.com' }).success).toBe(true);
  });

  it('rejects invalid email', () => {
    const r = clientFormSchema.safeParse({ fullName: 'X', email: 'not-email' });
    expect(r.success).toBe(false);
  });

  it('accepts empty email (optional)', () => {
    expect(clientFormSchema.safeParse({ fullName: 'X', email: '' }).success).toBe(true);
  });

  it('accepts unicode in fullName', () => {
    expect(clientFormSchema.safeParse({ fullName: "José O'Brien" }).success).toBe(true);
  });

  it('accepts single char fullName', () => {
    expect(clientFormSchema.safeParse({ fullName: 'Я' }).success).toBe(true);
  });
});

// ══════════════════════════════════════════════════════════
// 2. STATUS CATALOG — labels, stages, colors
// ══════════════════════════════════════════════════════════

describe('getStatusLabel', () => {
  it.each([
    ['documents_collection', 'Сбор документов'],
    ['documents_formation', 'Формирование документов'],
    ['sent_to_court', 'Отправка в суд'],
    ['case_number_assigned', 'Присвоен номер'],
    ['left_without_motion', 'Без движения'],
    ['application_returned', 'Заявление возвращено'],
    ['waiting_hearing', 'Назначено заседание'],
    ['hearing_postponed', 'Перенос заседания'],
    ['local_settlement', 'Локальное мировое'],
    ['proceedings_terminated', 'Производство прекращено'],
    ['creditors_plans_approved', 'Соб. кред. утверждение планов'],
    ['plan_approved_by_court', 'Утв. плана в суде'],
    ['plan_execution', 'Выполнение плана РД'],
    ['creditors_to_realization', 'Соб. кред. переход в РИ'],
    ['excluded_from_mass', 'Исключение КМ'],
    ['auction', 'Торги'],
    ['completed', 'Процедура завершена'],
    ['other_au_finished', 'Другой АУ · завершено'],
    ['client_refused', 'Отказ клиента'],
  ])('maps %s → %s', (status, label) => {
    expect(getStatusLabel(status)).toBe(label);
  });

  it('maps legacy codes through the catalog aliases', () => {
    expect(getStatusLabel('documents_decision')).toBe('Присвоен номер');
    // Эти коды снова живые статусы, а не алиасы.
    expect(getStatusLabel('restructuring')).toBe('Реструктуризация');
    expect(getStatusLabel('realization')).toBe('Реализация');
  });

  it('returns raw status for unknown', () => {
    expect(getStatusLabel('unknown_status')).toBe('unknown_status');
  });

  it('returns empty string for empty input', () => {
    expect(getStatusLabel('')).toBe('');
  });
});

describe('getStatusBadgeClass', () => {
  it('colors before-court statuses blue', () => {
    expect(getStatusBadgeClass('documents_collection')).toContain('bg-blue');
  });

  it('colors court statuses purple', () => {
    expect(getStatusBadgeClass('waiting_hearing')).toContain('bg-purple');
  });

  it('colors restructuring statuses teal', () => {
    expect(getStatusBadgeClass('plan_execution')).toContain('bg-teal');
  });

  it('colors realization statuses amber', () => {
    expect(getStatusBadgeClass('auction')).toContain('bg-amber');
  });

  it('colors action statuses amber', () => {
    expect(getStatusBadgeClass('left_without_motion')).toContain('bg-amber');
    expect(getStatusBadgeClass('hearing_postponed')).toContain('bg-amber');
  });

  it('colors stop statuses red', () => {
    expect(getStatusBadgeClass('proceedings_terminated')).toContain('bg-red');
  });

  it('returns gray for unknown status', () => {
    expect(getStatusBadgeClass('xxx')).toContain('bg-gray');
  });
});

describe('getStatusDotClass', () => {
  it('returns dot color for known status', () => {
    expect(getStatusDotClass('auction')).toContain('bg-amber');
  });

  it('returns red for stop status', () => {
    expect(getStatusDotClass('proceedings_terminated')).toContain('bg-red');
  });

  it('returns gray for unknown', () => {
    expect(getStatusDotClass('xxx')).toContain('bg-gray');
  });
});

describe('STATUS_LABELS completeness', () => {
  it('has labels for all 25 statuses', () => {
    expect(Object.keys(STATUS_LABELS)).toHaveLength(25);
    expect(CLIENT_STATUSES).toHaveLength(25);
    for (const status of CLIENT_STATUSES) {
      expect(STATUS_LABELS[status]).toBeTruthy();
    }
  });
});

// ══════════════════════════════════════════════════════════
// 3. CLIENT CATEGORY LOGIC
// ══════════════════════════════════════════════════════════

describe('category classification', () => {
  it('splits statuses into the three legacy categories', () => {
    expect(BEFORE_COURT_STATUSES).toEqual([
      'documents_collection',
      'documents_formation',
      'sent_to_court',
      'vns',
    ]);
    expect(IN_COURT_STATUSES).toContain('waiting_hearing');
    expect(IN_COURT_STATUSES).toContain('plan_execution');
    expect(COMPLETED_STATUSES).toContain('auction');
    expect(COMPLETED_STATUSES).toContain('completed');
    expect(BEFORE_COURT_STATUSES.length + IN_COURT_STATUSES.length + COMPLETED_STATUSES.length)
      .toBe(CLIENT_STATUSES.length);
  });

  it.each([
    ['documents_collection', 'before_court'],
    ['sent_to_court', 'before_court'],
    ['case_number_assigned', 'court'],
    ['waiting_hearing', 'court'],
    ['plan_execution', 'restructuring'],
    ['auction', 'realization'],
    ['completed', 'completed'],
  ])('%s belongs to %s stage', (status, stage) => {
    expect(getStatusStage(status)).toBe(stage);
  });

  it('maps stages to the three legacy category labels', () => {
    expect(getCategoryLabel('documents_collection')).toBe('ДО подачи в суд');
    expect(getCategoryLabel('waiting_hearing')).toBe('УЖЕ в суде');
    expect(getCategoryLabel('auction')).toBe('Завершено');
    expect(getCategoryLabel('completed')).toBe('Завершено');
  });

  it('keeps legacy codes visible in categories', () => {
    expect(getCategoryLabel('documents_decision')).toBe('УЖЕ в суде');
    expect(getCategoryLabel('realization')).toBe('Завершено');
  });

  it('unknown status → dash', () => {
    expect(getCategoryLabel('xxx')).toBe('—');
  });
});

// ══════════════════════════════════════════════════════════
// 4. LEGACY EIGHT-STEP PROGRESS
// ══════════════════════════════════════════════════════════

describe('legacy progress calculation', () => {
  const STAGE_COUNT = 8;

  function calculateProgress(currentStatus: string): number {
    const idx = LEGACY_PROGRESS_INDEX[currentStatus];
    if (idx === undefined) return 0;
    // «Завершено» — терминальный статус: все восемь этапов пройдены.
    if (getStatusStage(currentStatus) === 'completed') return 100;
    return ((idx + 0.5) / STAGE_COUNT) * 100;
  }

  it('first status → ~6.25%', () => {
    expect(calculateProgress('documents_collection')).toBeCloseTo(6.25, 1);
  });

  it('middle status → ~56.25%', () => {
    expect(calculateProgress('waiting_hearing')).toBeCloseTo(56.25, 1);
  });

  it('realization stage → ~81.25%', () => {
    expect(calculateProgress('realization')).toBeCloseTo(81.25, 1);
    expect(calculateProgress('auction')).toBeCloseTo(81.25, 1);
  });

  it('completed → 100%', () => {
    expect(calculateProgress('completed')).toBe(100);
  });

  it('unknown status → 0', () => {
    expect(calculateProgress('nonexistent')).toBe(0);
  });

  it('keeps every catalog status on the 0..7 scale', () => {
    for (const status of CLIENT_STATUSES) {
      const index = LEGACY_PROGRESS_INDEX[status];
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThanOrEqual(7);
    }
  });

  it('is non-decreasing across the catalog order', () => {
    const values = CLIENT_STATUSES.map(calculateProgress);
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    }
  });
});

// ══════════════════════════════════════════════════════════
// 5. FILE SIZE FORMATTING
// ══════════════════════════════════════════════════════════

describe('formatFileSize', () => {
  function formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  }

  it('0 bytes', () => expect(formatFileSize(0)).toBe('0 B'));
  it('500 bytes', () => expect(formatFileSize(500)).toBe('500 B'));
  it('1 KB', () => expect(formatFileSize(1024)).toBe('1 KB'));
  it('1.5 MB', () => expect(formatFileSize(1572864)).toBe('1.5 MB'));
  it('1 GB', () => expect(formatFileSize(1073741824)).toBe('1 GB'));
});

// ══════════════════════════════════════════════════════════
// 6. INITIALS EXTRACTION
// ══════════════════════════════════════════════════════════

describe('initials from name', () => {
  function getInitials(fullName: string): string {
    return fullName.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
  }

  it('two words', () => expect(getInitials('Иванов Иван')).toBe('ИИ'));
  it('three words', () => expect(getInitials('Петров Пётр Петрович')).toBe('ПП'));
  it('single word', () => expect(getInitials('Сидоров')).toBe('С'));
  it('empty string', () => expect(getInitials('')).toBe(''));
  it('latin', () => expect(getInitials('John Doe')).toBe('JD'));
  it('hyphenated', () => expect(getInitials('Иванов-Петров Сергей')).toBe('ИС'));
});

// ══════════════════════════════════════════════════════════
// 7. PHONE VALIDATION
// ══════════════════════════════════════════════════════════

describe('phone normalization', () => {
  // Replicating normalizePhoneToE164 logic
  function normalizePhone(raw: string): string | null {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('8')) return '+7' + digits.slice(1);
    if (digits.length === 10) return '+7' + digits;
    if (raw.startsWith('+') && digits.length >= 10) return '+' + digits;
    return null;
  }

  it('10 digits → +7...', () => expect(normalizePhone('9991234567')).toBe('+79991234567'));
  it('8... → +7...', () => expect(normalizePhone('89991234567')).toBe('+79991234567'));
  it('+7... passthrough', () => expect(normalizePhone('+79991234567')).toBe('+79991234567'));
  it('formatted → +7...', () => expect(normalizePhone('+7 (999) 123-45-67')).toBe('+79991234567'));
  it('too short → null', () => expect(normalizePhone('123')).toBe(null));
  it('empty → null', () => expect(normalizePhone('')).toBe(null));
  it('international', () => expect(normalizePhone('+4915112345678')).toBe('+4915112345678'));
});

// ══════════════════════════════════════════════════════════
// 8. INN VALIDATION
// ══════════════════════════════════════════════════════════

describe('INN validation', () => {
  function validateInn(inn: string, partnerType: string): string | null {
    const digits = inn.replace(/\D/g, '');
    if (partnerType === 'legal' && digits.length !== 10) return 'ИНН юрлица: 10 цифр';
    if (partnerType === 'entrepreneur' && digits.length !== 12) return 'ИНН ИП: 12 цифр';
    if (partnerType === 'individual' && digits.length !== 10 && digits.length !== 12) return 'ИНН: 10 или 12 цифр';
    return null;
  }

  it('legal 10 digits OK', () => expect(validateInn('7701234567', 'legal')).toBeNull());
  it('legal 12 digits FAIL', () => expect(validateInn('770123456789', 'legal')).not.toBeNull());
  it('entrepreneur 12 digits OK', () => expect(validateInn('770123456789', 'entrepreneur')).toBeNull());
  it('entrepreneur 10 digits FAIL', () => expect(validateInn('7701234567', 'entrepreneur')).not.toBeNull());
  it('empty string', () => expect(validateInn('', 'legal')).not.toBeNull());
});

// ══════════════════════════════════════════════════════════
// 9. SYNTH CHANGE HELPER
// ══════════════════════════════════════════════════════════

describe('syntheticChange', () => {
  function syntheticChange(name: string, value: string) {
    return { target: { name, value } } as React.ChangeEvent<HTMLInputElement>;
  }

  it('creates event with name and value', () => {
    const e = syntheticChange('email', 'test@test.com');
    expect(e.target.name).toBe('email');
    expect(e.target.value).toBe('test@test.com');
  });

  it('handles empty value', () => {
    const e = syntheticChange('phone', '');
    expect(e.target.value).toBe('');
  });
});

// ══════════════════════════════════════════════════════════
// 10. PAGES FLATTEN (infinite query)
// ══════════════════════════════════════════════════════════

describe('pages flatten', () => {
  interface Item { id: string }

  function flattenPages(pages: Item[][] | undefined): Item[] {
    return (pages ?? []).flatMap((p) => p);
  }

  it('flattens multiple pages', () => {
    const pages = [[{ id: '1' }, { id: '2' }], [{ id: '3' }]];
    expect(flattenPages(pages)).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
  });

  it('handles undefined', () => {
    expect(flattenPages(undefined)).toEqual([]);
  });

  it('handles empty pages', () => {
    expect(flattenPages([[], []])).toEqual([]);
  });

  it('single page', () => {
    expect(flattenPages([[{ id: '1' }]])).toEqual([{ id: '1' }]);
  });
});

// ══════════════════════════════════════════════════════════
// 11. STATUS TRANSITIONS (catalog fallback)
// ══════════════════════════════════════════════════════════

describe('status transitions validity', () => {
  function canTransition(from: string, to: string): boolean {
    return getAllowedTransitions(from).includes(to as ClientStatus);
  }

  it('documents_collection → documents_formation allowed', () => {
    expect(canTransition('documents_collection', 'documents_formation')).toBe(true);
  });

  it('documents_collection → sent_to_court NOT allowed', () => {
    expect(canTransition('documents_collection', 'sent_to_court')).toBe(false);
  });

  it('waiting_hearing → creditors_plans_approved allowed', () => {
    expect(canTransition('waiting_hearing', 'creditors_plans_approved')).toBe(true);
  });

  it('plan_execution → completed allowed', () => {
    expect(canTransition('plan_execution', 'completed')).toBe(true);
  });

  it('auction → excluded_from_mass allowed (rollback)', () => {
    expect(canTransition('auction', 'excluded_from_mass')).toBe(true);
  });

  it('completed → auction allowed (reopen)', () => {
    expect(canTransition('completed', 'auction')).toBe(true);
  });

  it('completed → documents_collection NOT allowed', () => {
    expect(canTransition('completed', 'documents_collection')).toBe(false);
  });

  it('every status has at least one transition, кроме терминальных', () => {
    expect(Object.keys(ALLOWED_TRANSITIONS)).toHaveLength(25);
    for (const status of CLIENT_STATUSES) {
      const terminal = ['duplicate', 'wrongly_added'].includes(status);
      expect(ALLOWED_TRANSITIONS[status].length).toBeGreaterThanOrEqual(terminal ? 0 : 1);
    }
  });

  it('all transition targets are valid statuses', () => {
    const allStatuses = new Set<string>(CLIENT_STATUSES);
    for (const targets of Object.values(ALLOWED_TRANSITIONS)) {
      for (const target of targets) {
        expect(allStatuses.has(target)).toBe(true);
      }
    }
  });
});

// ══════════════════════════════════════════════════════════
// 12. MONEY FORMATTING
// ══════════════════════════════════════════════════════════

describe('money formatting', () => {
  function formatMoney(kopecks: number): string {
    return (kopecks / 100).toLocaleString('ru-RU', { maximumFractionDigits: 0 }) + ' ₽';
  }

  it('1500000 kopecks → 15 000 ₽', () => {
    expect(formatMoney(1500000)).toMatch(/15[\s\u00a0]000 ₽/);
  });

  it('0 → 0 ₽', () => {
    expect(formatMoney(0)).toBe('0 ₽');
  });

  it('99 kopecks → 1 ₽ (rounded)', () => {
    expect(formatMoney(99)).toBe('1 ₽');
  });

  it('100 kopecks → 1 ₽', () => {
    expect(formatMoney(100)).toBe('1 ₽');
  });
});
