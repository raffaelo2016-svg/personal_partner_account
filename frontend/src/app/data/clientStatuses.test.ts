import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TRANSITIONS,
  CLIENT_STATUSES,
  COMMENT_REQUIRED_STATUSES,
  LEGACY_PROGRESS_INDEX,
  LOCAL_STATUS_CATALOG,
  STAGES,
  STAGE_COLORS,
  STAGE_LABELS,
  STAGE_ORDER,
  STATUS_DESCRIPTIONS,
  STATUS_FLAG,
  STATUS_LABELS,
  STATUS_STAGE,
  getStatusCommentLabel,
  getStatusDescription,
  getStatusesByStage,
  getStatusStage,
  getStageLabel,
  isNeedsAction,
  isStopStatus,
  requiresComment,
  resolveStatusCatalog,
} from './clientStatuses';

describe('status catalog structure', () => {
  it('has 25 statuses and 5 stages', () => {
    expect(CLIENT_STATUSES).toHaveLength(25);
    expect(STAGE_ORDER).toHaveLength(5);
  });

  it('uses the agreed stage labels and colors', () => {
    expect(STAGE_LABELS).toEqual({
      before_court: 'До суда',
      court: 'В суде',
      restructuring: 'Реструктуризация',
      realization: 'Реализация',
      completed: 'Завершено',
    });
    expect(STAGE_COLORS).toEqual({
      before_court: '#2563EB',
      court: '#7C3AED',
      restructuring: '#0E9384',
      realization: '#D97706',
      completed: '#DC2626',
    });
    expect(STAGES.map((stage) => stage.value)).toEqual([...STAGE_ORDER]);
  });

  it('assigns every status to a stage', () => {
    for (const status of CLIENT_STATUSES) {
      expect(STAGE_ORDER).toContain(STATUS_STAGE[status]);
    }
  });

  it('splits statuses by stage counts', () => {
    expect(getStatusesByStage('before_court')).toHaveLength(4);
    expect(getStatusesByStage('court')).toHaveLength(8);
    expect(getStatusesByStage('restructuring')).toHaveLength(4);
    expect(getStatusesByStage('realization')).toHaveLength(4);
    expect(getStatusesByStage('completed')).toHaveLength(5);
  });

  it('has a non-empty description for every status', () => {
    for (const status of CLIENT_STATUSES) {
      expect(STATUS_DESCRIPTIONS[status].length).toBeGreaterThan(10);
    }
  });
});

describe('status flags and required comments', () => {
  it('marks action, stop and final statuses', () => {
    expect(STATUS_FLAG.left_without_motion).toBe('action');
    expect(STATUS_FLAG.application_returned).toBe('action');
    expect(STATUS_FLAG.hearing_postponed).toBe('action');
    expect(STATUS_FLAG.proceedings_terminated).toBe('stop');
    expect(STATUS_FLAG.completed).toBe('final');
    expect(STATUS_FLAG.documents_collection).toBeNull();
  });

  it('exposes action and stop helpers', () => {
    expect(isNeedsAction('left_without_motion')).toBe(true);
    expect(isNeedsAction('documents_collection')).toBe(false);
    expect(isStopStatus('proceedings_terminated')).toBe(true);
    expect(isStopStatus('completed')).toBe(false);
  });

  it('requires comments only for the three statuses from the spec', () => {
    expect(COMMENT_REQUIRED_STATUSES).toEqual([
      'proceedings_terminated',
      'application_returned',
      'left_without_motion',
    ]);
    for (const status of CLIENT_STATUSES) {
      expect(requiresComment(status)).toBe(COMMENT_REQUIRED_STATUSES.includes(status));
    }
  });

  it('uses status-specific comment hints', () => {
    expect(getStatusCommentLabel('proceedings_terminated')).toBe('Причина прекращения');
    expect(getStatusCommentLabel('application_returned')).toBe('Что требует суд');
    expect(getStatusCommentLabel('left_without_motion')).toBe('Что требует суд');
    expect(getStatusCommentLabel('documents_collection')).toBe('Комментарий');
  });
});

describe('catalog getters', () => {
  it('returns stage and description for known and legacy codes', () => {
    expect(getStatusStage('auction')).toBe('realization');
    expect(getStatusStage('realization')).toBe('realization');
    expect(getStatusStage('documents_decision')).toBe('court');
    expect(getStatusStage('xxx')).toBeNull();
    expect(getStatusDescription('auction')).toContain('торги');
    expect(getStatusDescription('xxx')).toBe('');
  });

  it('falls back to the raw stage label', () => {
    expect(getStageLabel('court')).toBe('В суде');
    expect(getStageLabel('unknown')).toBe('unknown');
  });
});

describe('resolveStatusCatalog', () => {
  it('returns local catalog when API did not answer', () => {
    expect(resolveStatusCatalog(null)).toBe(LOCAL_STATUS_CATALOG);
    expect(resolveStatusCatalog(undefined)).toBe(LOCAL_STATUS_CATALOG);
  });

  it('merges labels and descriptions from the API', () => {
    const resolved = resolveStatusCatalog({
      statuses: [
        {
          value: 'documents_collection',
          label: 'Сбор бумаг',
          description: 'Новое пояснение из API',
          comment_required: true,
        },
      ],
    });
    const entry = resolved.statuses.find((status) => status.value === 'documents_collection');
    expect(entry?.label).toBe('Сбор бумаг');
    expect(entry?.description).toBe('Новое пояснение из API');
    expect(entry?.comment_required).toBe(true);
    // Остальные статусы не потерялись.
    expect(resolved.statuses).toHaveLength(25);
  });

  it('uses API transitions when they are valid', () => {
    const resolved = resolveStatusCatalog({
      transitions: {
        documents_collection: ['sent_to_court'],
        broken_status: ['completed'],
      },
    });
    expect(resolved.transitions.documents_collection).toEqual(['sent_to_court']);
    expect(resolved.transitions.broken_status).toBeUndefined();
    // Не перечисленные в ответе переходы остаются локальными.
    expect(resolved.transitions.completed).toEqual(ALLOWED_TRANSITIONS.completed);
  });

  it('ignores unknown status codes from the API', () => {
    const resolved = resolveStatusCatalog({
      statuses: [{ value: 'brand_new_status', label: 'Новый' }],
    });
    expect(resolved.statuses.some((status) => (status.value as string) === 'brand_new_status')).toBe(false);
  });
});

describe('catalog integrity', () => {
  it('keeps local labels and transitions in sync', () => {
    expect(Object.keys(STATUS_LABELS)).toHaveLength(25);
    expect(Object.keys(ALLOWED_TRANSITIONS)).toHaveLength(25);
    expect(Object.keys(LEGACY_PROGRESS_INDEX).length).toBeGreaterThanOrEqual(17);
  });
});
