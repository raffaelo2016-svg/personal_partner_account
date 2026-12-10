import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  CalendarClock,
  CalendarX2,
  CheckCircle2,
  Copy,
  FileCog,
  FileText,
  Gavel,
  Handshake,
  Hash,
  Home,
  ListChecks,
  PauseCircle,
  Scale,
  Send,
  Timer,
  Undo2,
  UserX,
  Users,
  XCircle,
} from 'lucide-react';
import type { ComponentType } from 'react';

// ─────────────────────────────────────────────────────────────────────────────
// Каталог статусов дела: 25 статусов, 5 этапов.
// Источник истины — docs/STATUSES_17.md.
// ─────────────────────────────────────────────────────────────────────────────

export const CLIENT_STATUSES = [
  'documents_collection',
  'documents_formation',
  'sent_to_court',
  'vns',
  'case_number_assigned',
  'left_without_motion',
  'application_returned',
  'waiting_hearing',
  'hearing_postponed',
  'local_settlement',
  'proceedings_terminated',
  'other_au_waiting',
  'restructuring',
  'creditors_plans_approved',
  'plan_approved_by_court',
  'plan_execution',
  'creditors_to_realization',
  'realization',
  'excluded_from_mass',
  'auction',
  'completed',
  'other_au_finished',
  'client_refused',
  'duplicate',
  'wrongly_added',
] as const;

export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const STAGE_ORDER = [
  'before_court',
  'court',
  'restructuring',
  'realization',
  'completed',
] as const;

export type ClientStage = (typeof STAGE_ORDER)[number];

export interface StageInfo {
  value: ClientStage;
  label: string;
  color: string;
}

export const STAGES: StageInfo[] = [
  { value: 'before_court', label: 'До суда', color: '#2563EB' },
  { value: 'court', label: 'В суде', color: '#7C3AED' },
  { value: 'restructuring', label: 'Реструктуризация', color: '#0E9384' },
  { value: 'realization', label: 'Реализация', color: '#D97706' },
  { value: 'completed', label: 'Завершено', color: '#64748B' },
];

export const STAGE_LABELS: Record<ClientStage, string> = {
  before_court: 'До суда',
  court: 'В суде',
  restructuring: 'Реструктуризация',
  realization: 'Реализация',
  completed: 'Завершено',
};

export const STAGE_COLORS: Record<ClientStage, string> = {
  before_court: '#2563EB',
  court: '#7C3AED',
  restructuring: '#0E9384',
  realization: '#D97706',
  completed: '#DC2626',
};

export const STATUS_STAGE: Record<ClientStatus, ClientStage> = {
  documents_collection: 'before_court',
  documents_formation: 'before_court',
  sent_to_court: 'before_court',
  vns: 'before_court',
  case_number_assigned: 'court',
  left_without_motion: 'court',
  application_returned: 'court',
  waiting_hearing: 'court',
  hearing_postponed: 'court',
  local_settlement: 'court',
  proceedings_terminated: 'court',
  restructuring: 'restructuring',
  creditors_plans_approved: 'restructuring',
  plan_approved_by_court: 'restructuring',
  plan_execution: 'restructuring',
  creditors_to_realization: 'realization',
  realization: 'realization',
  excluded_from_mass: 'realization',
  auction: 'realization',
  other_au_waiting: 'court',
  completed: 'completed',
  other_au_finished: 'completed',
  client_refused: 'completed',
  duplicate: 'completed',
  wrongly_added: 'completed',
};

export const STATUS_LABELS: Record<ClientStatus, string> = {
  documents_collection: 'Сбор документов',
  documents_formation: 'Формирование документов',
  sent_to_court: 'Отправка в суд',
  vns: 'ВНС',
  case_number_assigned: 'Присвоен номер',
  left_without_motion: 'Без движения',
  application_returned: 'Заявление возвращено',
  waiting_hearing: 'Назначено заседание',
  hearing_postponed: 'Перенос заседания',
  local_settlement: 'Локальное мировое',
  proceedings_terminated: 'Производство прекращено',
  restructuring: 'Реструктуризация',
  creditors_plans_approved: 'Соб. кред. утверждение планов',
  plan_approved_by_court: 'Утв. плана в суде',
  plan_execution: 'Выполнение плана РД',
  creditors_to_realization: 'Соб. кред. переход в РИ',
  realization: 'Реализация',
  excluded_from_mass: 'Исключение КМ',
  auction: 'Торги',
  other_au_waiting: 'Другой АУ · ждём нашего',
  completed: 'Процедура завершена',
  other_au_finished: 'Другой АУ · завершено',
  client_refused: 'Отказ клиента',
  duplicate: 'Дубль',
  wrongly_added: 'Ошибочно внесён',
};

export const STATUS_DESCRIPTIONS: Record<ClientStatus, string> = {
  documents_collection:
    'Собираем у клиента паспорт, СНИЛС, ИНН, справки о долгах и доходах.',
  documents_formation:
    'Юристы готовят заявление и приложения: список кредиторов, опись имущества, выписки.',
  sent_to_court:
    'Пакет подан в арбитраж, ждём регистрации заявления судом.',
  vns: 'ВНС — пометка по делу, отдельного пояснения нет.',
  case_number_assigned:
    'Суд зарегистрировал заявление, делу присвоен номер А…, заседание ещё не назначено.',
  left_without_motion:
    'Суд оставил заявление без движения: нужно устранить недостатки в срок из определения.',
  application_returned:
    'Суд вернул заявление. Дело не закрыто: устраняем недоработки и подаём снова.',
  waiting_hearing:
    'Есть дата заседания; до неё дело идёт без действий.',
  hearing_postponed:
    'Заседание отложено или перенесено: ждём новую дату.',
  local_settlement:
    'Мировое соглашение с отдельным кредитором, чаще с банком: долг гасится по договору, дело продолжается.',
  proceedings_terminated:
    'Суд прекратил производство по делу. Нужна причина. Возобновляется повторной подачей.',
  restructuring:
    'Суд ввёл реструктуризацию долгов: процедура идёт, план пока не утверждён.',
  creditors_plans_approved:
    'Собрание кредиторов утвердило план реструктуризации или погашения долгов.',
  plan_approved_by_court:
    'Суд утвердил план реструктуризации долгов, дальше клиент платит по графику.',
  plan_execution:
    'Клиент исполняет утверждённый план: платежи по графику, отчёты управляющего.',
  creditors_to_realization:
    'Собрание кредиторов решило перейти от реструктуризации к реализации имущества.',
  realization:
    'Суд ввёл реализацию имущества: процедура идёт, имущество готовят к торгам.',
  excluded_from_mass:
    'Суд исключил имущество из конкурсной массы (единственное жильё, личные вещи), оно не продаётся.',
  auction:
    'Имущество выставлено на электронную площадку, идут торги и расчёты с кредиторами.',
  other_au_waiting:
    'Дело ведёт другой управляющий: подали заявление на смену, ждём назначения нашего АУ. Работа не закрыта.',
  completed:
    'Суд завершил процедуру, клиент освобождён от обязательств.',
  other_au_finished:
    'Управляющим остаётся чужой АУ, смены не будет — мы по делу не работаем.',
  client_refused:
    'Клиент отказался от работы с нами.',
  duplicate:
    'Карточка заведена дважды: клиент уже есть в базе.',
  wrongly_added:
    'Карточка заведена по ошибке: завели не того человека.',
};

export type StatusFlag = 'action' | 'stop' | 'final' | null;

export const STATUS_FLAG: Record<ClientStatus, StatusFlag> = {
  documents_collection: null,
  documents_formation: null,
  sent_to_court: null,
  vns: null,
  case_number_assigned: null,
  left_without_motion: 'action',
  application_returned: 'action',
  waiting_hearing: null,
  hearing_postponed: 'action',
  local_settlement: null,
  proceedings_terminated: 'stop',
  restructuring: null,
  creditors_plans_approved: null,
  plan_approved_by_court: null,
  plan_execution: null,
  creditors_to_realization: null,
  realization: null,
  excluded_from_mass: null,
  auction: null,
  other_au_waiting: 'action',
  completed: 'final',
  other_au_finished: 'final',
  client_refused: 'final',
  duplicate: 'final',
  wrongly_added: 'final',
};

export const COMMENT_REQUIRED_STATUSES: ClientStatus[] = [
  'proceedings_terminated',
  'application_returned',
  'left_without_motion',
];

export const STATUS_COMMENT_LABELS: Partial<Record<ClientStatus, string>> = {
  proceedings_terminated: 'Причина прекращения',
  application_returned: 'Что требует суд',
  left_without_motion: 'Что требует суд',
};

// ─────────────────────────────────────────────────────────────────────────────
// Совместимость со старыми кодами. В базе и CRM ещё могут жить старые
// значения, поэтому подписи и цвета для них остаются доступными.
// ─────────────────────────────────────────────────────────────────────────────

// ``restructuring`` и ``realization`` вернулись как статусы 03.12.2026,
// поэтому алиас остался только для давно выведенного кода.
export const LEGACY_STATUS_ALIASES: Record<string, ClientStatus> = {
  documents_decision: 'case_number_assigned',
};

/**
 * Приводит новый или старый код к актуальному статусу каталога.
 * Возвращает null для неизвестного кода.
 */
export function normalizeClientStatus(value: string): ClientStatus | null {
  if (isClientStatus(value)) return value;
  return LEGACY_STATUS_ALIASES[value] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Цвета: базово по этапу; действие — янтарный, стоп — красный.
// ─────────────────────────────────────────────────────────────────────────────

const STAGE_BADGE: Record<ClientStage, { badge: string; bordered: string; dot: string }> = {
  before_court: {
    badge: 'bg-blue-100 text-blue-700',
    bordered: 'bg-blue-100 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
  },
  court: {
    badge: 'bg-purple-100 text-purple-700',
    bordered: 'bg-purple-100 text-purple-700 border-purple-200',
    dot: 'bg-purple-500',
  },
  restructuring: {
    badge: 'bg-teal-100 text-teal-700',
    bordered: 'bg-teal-100 text-teal-700 border-teal-200',
    dot: 'bg-teal-500',
  },
  realization: {
    badge: 'bg-amber-100 text-amber-700',
    bordered: 'bg-amber-100 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
  },
  completed: {
    badge: 'bg-red-100 text-red-700',
    bordered: 'bg-red-100 text-red-700 border-red-200',
    dot: 'bg-red-500',
  },
};

const ACTION_BADGE = {
  badge: 'bg-amber-100 text-amber-700',
  bordered: 'bg-amber-100 text-amber-700 border-amber-200',
  dot: 'bg-amber-500',
};

const STOP_BADGE = {
  badge: 'bg-red-100 text-red-700',
  bordered: 'bg-red-100 text-red-700 border-red-200',
  dot: 'bg-red-500',
};

function visuals(status: ClientStatus) {
  if (STATUS_FLAG[status] === 'action') return ACTION_BADGE;
  if (STATUS_FLAG[status] === 'stop') return STOP_BADGE;
  return STAGE_BADGE[STATUS_STAGE[status]];
}

export const STATUS_BADGE_CLASSES = Object.fromEntries(
  CLIENT_STATUSES.map((status) => [status, visuals(status).badge]),
) as Record<ClientStatus, string>;

export const STATUS_BADGE_BORDERED = Object.fromEntries(
  CLIENT_STATUSES.map((status) => [status, visuals(status).bordered]),
) as Record<ClientStatus, string>;

export const STATUS_DOT_CLASSES = Object.fromEntries(
  CLIENT_STATUSES.map((status) => [status, visuals(status).dot]),
) as Record<ClientStatus, string>;

type Icon = ComponentType<{ className?: string }>;

const STAGE_ICON_COLOR: Record<ClientStage, string> = {
  before_court: 'text-blue-600',
  court: 'text-purple-600',
  restructuring: 'text-teal-600',
  realization: 'text-amber-600',
  completed: 'text-red-600',
};

function iconColor(status: ClientStatus): string {
  if (STATUS_FLAG[status] === 'action') return 'text-amber-600';
  if (STATUS_FLAG[status] === 'stop') return 'text-red-600';
  return STAGE_ICON_COLOR[STATUS_STAGE[status]];
}

const STATUS_ICONS: Record<ClientStatus, Icon> = {
  documents_collection: FileText,
  documents_formation: FileCog,
  sent_to_court: Send,
  vns: Scale,
  case_number_assigned: Hash,
  left_without_motion: PauseCircle,
  application_returned: Undo2,
  waiting_hearing: CalendarClock,
  hearing_postponed: CalendarX2,
  local_settlement: Handshake,
  proceedings_terminated: Ban,
  restructuring: Timer,
  creditors_plans_approved: ListChecks,
  plan_approved_by_court: BadgeCheck,
  plan_execution: Timer,
  creditors_to_realization: Users,
  realization: Gavel,
  excluded_from_mass: Home,
  auction: Gavel,
  other_au_waiting: Users,
  completed: CheckCircle2,
  other_au_finished: UserX,
  client_refused: XCircle,
  duplicate: Copy,
  wrongly_added: AlertTriangle,
};

export const STATUS_OPTIONS: {
  value: ClientStatus;
  label: string;
  icon: Icon;
  color: string;
}[] = CLIENT_STATUSES.map((status) => ({
  value: status,
  label: STATUS_LABELS[status],
  icon: STATUS_ICONS[status],
  color: iconColor(status),
}));

// ─────────────────────────────────────────────────────────────────────────────
// Базовые проверки и геттеры
// ─────────────────────────────────────────────────────────────────────────────

export function isClientStatus(value: string): value is ClientStatus {
  return (CLIENT_STATUSES as readonly string[]).includes(value);
}

export function isClientStage(value: string): value is ClientStage {
  return (STAGE_ORDER as readonly string[]).includes(value);
}

// Партнёр видит только факт завершения: любую причину из этапа «Завершено»
// показываем одним словом, без разбивки на подстатусы.
export function getPartnerStatusLabel(status: string): string {
  return getStatusStage(status) === 'completed' ? 'Завершено' : getStatusLabel(status);
}

// Статусы-причины внутри этапа «Завершено»: партнёру их не показываем.
export const PARTNER_HIDDEN_FINISH_STATUSES: ClientStatus[] = [
  'other_au_finished',
  'client_refused',
  'duplicate',
  'wrongly_added',
];

export function getStatusLabel(status: string): string {
  const normalized = normalizeClientStatus(status);
  return normalized ? STATUS_LABELS[normalized] : status;
}

export function getStatusBadgeClass(status: string, bordered = false): string {
  const normalized = normalizeClientStatus(status);
  if (normalized) {
    return bordered ? STATUS_BADGE_BORDERED[normalized] : STATUS_BADGE_CLASSES[normalized];
  }
  return bordered ? 'bg-gray-100 text-gray-700 border-gray-200' : 'bg-gray-100 text-gray-700';
}

export function getStatusDotClass(status: string): string {
  const normalized = normalizeClientStatus(status);
  return normalized ? STATUS_DOT_CLASSES[normalized] : 'bg-gray-500';
}

export function getStatusStage(status: string): ClientStage | null {
  const normalized = normalizeClientStatus(status);
  return normalized ? STATUS_STAGE[normalized] : null;
}

export function getStageLabel(stage: string): string {
  return isClientStage(stage) ? STAGE_LABELS[stage] : stage;
}

export function getStageColor(stage: string): string {
  return isClientStage(stage) ? STAGE_COLORS[stage] : '#64748B';
}

export function getStatusDescription(status: string): string {
  const normalized = normalizeClientStatus(status);
  return normalized ? STATUS_DESCRIPTIONS[normalized] : '';
}

export function getStatusFlag(status: string): StatusFlag {
  const normalized = normalizeClientStatus(status);
  return normalized ? STATUS_FLAG[normalized] : null;
}

export function isNeedsAction(status: string): boolean {
  return getStatusFlag(status) === 'action';
}

export function isStopStatus(status: string): boolean {
  return getStatusFlag(status) === 'stop';
}

export function requiresComment(status: string): boolean {
  const normalized = normalizeClientStatus(status);
  return normalized ? COMMENT_REQUIRED_STATUSES.includes(normalized) : false;
}

export function getStatusCommentLabel(status: string): string {
  const normalized = normalizeClientStatus(status);
  return (normalized && STATUS_COMMENT_LABELS[normalized]) || 'Комментарий';
}

export function getStatusesByStage(
  stage: ClientStage,
  statuses: readonly ClientStatus[] = CLIENT_STATUSES,
): ClientStatus[] {
  return statuses.filter((status) => STATUS_STAGE[status] === stage);
}

export function getCategoryLabel(status: string): string {
  const stage = getStatusStage(status);
  if (stage === 'before_court') return 'ДО подачи в суд';
  if (stage === 'court' || stage === 'restructuring') return 'УЖЕ в суде';
  if (stage === 'realization' || stage === 'completed') return 'Завершено';
  return '—';
}

// Три старых категории сохранены для партнёрских экранов и фильтров.
export const BEFORE_COURT_STATUSES: ClientStatus[] = getStatusesByStage('before_court');
export const IN_COURT_STATUSES: ClientStatus[] = [
  ...getStatusesByStage('court'),
  ...getStatusesByStage('restructuring'),
];
export const COMPLETED_STATUSES: ClientStatus[] = [
  ...getStatusesByStage('realization'),
  ...getStatusesByStage('completed'),
];

// ─────────────────────────────────────────────────────────────────────────────
// Переходы
// ─────────────────────────────────────────────────────────────────────────────

export const ALLOWED_TRANSITIONS: Record<ClientStatus, ClientStatus[]> = {
  documents_collection: ['documents_formation'],
  documents_formation: ['sent_to_court', 'documents_collection', 'vns'],
  sent_to_court: ['case_number_assigned', 'application_returned', 'documents_formation', 'vns'],
  vns: ['sent_to_court', 'documents_formation'],
  case_number_assigned: [
    'left_without_motion',
    'application_returned',
    'waiting_hearing',
    'proceedings_terminated',
  ],
  left_without_motion: ['case_number_assigned', 'application_returned'],
  application_returned: ['sent_to_court', 'case_number_assigned'],
  waiting_hearing: [
    'hearing_postponed',
    'local_settlement',
    'creditors_plans_approved',
    'creditors_to_realization',
    'proceedings_terminated',
  ],
  hearing_postponed: ['waiting_hearing', 'local_settlement'],
  local_settlement: ['waiting_hearing', 'creditors_plans_approved', 'creditors_to_realization'],
  proceedings_terminated: ['sent_to_court'],
  restructuring: ['creditors_plans_approved', 'plan_approved_by_court', 'proceedings_terminated'],
  creditors_plans_approved: [
    'plan_approved_by_court',
    'creditors_to_realization',
    'proceedings_terminated',
  ],
  plan_approved_by_court: [
    'plan_execution',
    'creditors_to_realization',
    'proceedings_terminated',
  ],
  plan_execution: ['creditors_to_realization', 'completed'],
  creditors_to_realization: ['realization', 'excluded_from_mass', 'auction', 'completed'],
  realization: ['excluded_from_mass', 'auction', 'completed'],
  excluded_from_mass: ['auction', 'completed'],
  auction: ['completed', 'other_au_waiting', 'excluded_from_mass', 'creditors_to_realization'],
  other_au_waiting: [
    'case_number_assigned',
    'waiting_hearing',
    'restructuring',
    'realization',
    'auction',
    'other_au_finished',
    'client_refused',
  ],
  completed: ['auction', 'plan_execution', 'realization'],
  other_au_finished: ['auction', 'other_au_waiting'],
  client_refused: ['auction'],
  duplicate: [],
  wrongly_added: [],
};

export function getAllowedTransitions(
  status: string,
  transitions: Record<string, ClientStatus[]> = ALLOWED_TRANSITIONS,
): ClientStatus[] {
  const normalized = normalizeClientStatus(status);
  return normalized ? transitions[normalized] ?? [] : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Старая восьмишаговая шкала (партнёрский кабинет).
// Новые коды раскладываются по прежним восьми шагам, чтобы вёрстка и логика
// партнёрских страниц остались прежними. Старые коды оставлены как алиасы.
// ─────────────────────────────────────────────────────────────────────────────

export const LEGACY_PROGRESS_INDEX: Record<string, number> = {
  documents_collection: 0,
  documents_formation: 1,
  sent_to_court: 2,
  vns: 2,
  case_number_assigned: 3,
  left_without_motion: 3,
  application_returned: 3,
  waiting_hearing: 4,
  hearing_postponed: 4,
  local_settlement: 4,
  proceedings_terminated: 4,
  creditors_plans_approved: 5,
  plan_approved_by_court: 5,
  plan_execution: 5,
  creditors_to_realization: 6,
  excluded_from_mass: 6,
  auction: 6,
  other_au_waiting: 4,
  completed: 7,
  other_au_finished: 7,
  client_refused: 7,
  duplicate: 7,
  wrongly_added: 7,
  // Старые коды, которые ещё могут встретиться в записях.
  documents_decision: 3,
  restructuring: 5,
  realization: 6,
};

// ─────────────────────────────────────────────────────────────────────────────
// Каталог для интерфейса: локальная копия + подмешивание ответа API
// GET /api/admin/client-statuses (если эндпоинт уже поднят).
// ─────────────────────────────────────────────────────────────────────────────

export interface StatusCatalogEntry {
  value: ClientStatus;
  label: string;
  stage: ClientStage;
  description: string;
  flag: StatusFlag;
  comment_required: boolean;
}

export interface StatusCatalogStage {
  value: ClientStage;
  label: string;
  color: string;
}

export interface ResolvedStatusCatalog {
  stages: StatusCatalogStage[];
  statuses: StatusCatalogEntry[];
  transitions: Record<string, ClientStatus[]>;
}

export const LOCAL_STATUS_CATALOG: ResolvedStatusCatalog = {
  stages: STAGES.map((stage) => ({ ...stage })),
  statuses: CLIENT_STATUSES.map((status) => ({
    value: status,
    label: STATUS_LABELS[status],
    stage: STATUS_STAGE[status],
    description: STATUS_DESCRIPTIONS[status],
    flag: STATUS_FLAG[status],
    comment_required: COMMENT_REQUIRED_STATUSES.includes(status),
  })),
  transitions: ALLOWED_TRANSITIONS,
};

export interface RemoteClientStatusStage {
  value: string;
  label: string;
}

export interface RemoteClientStatus {
  value: string;
  label?: string;
  stage?: string;
  description?: string;
  flag?: StatusFlag;
  comment_required?: boolean;
}

export interface RemoteClientStatusCatalog {
  stages?: RemoteClientStatusStage[];
  statuses?: RemoteClientStatus[];
  transitions?: Record<string, string[]>;
}

const VALID_FLAGS: StatusFlag[] = ['action', 'stop', 'final', null];

/**
 * Собирает каталог для UI: локальные данные — база, ответ API — уточнение.
 * Неизвестные коды из API игнорируются, отсутствующие в ответе статусы
 * остаются из локального каталога.
 */
export function resolveStatusCatalog(
  remote?: RemoteClientStatusCatalog | null,
): ResolvedStatusCatalog {
  if (!remote) return LOCAL_STATUS_CATALOG;

  const stages = LOCAL_STATUS_CATALOG.stages.map((stage) => {
    const remoteStage = remote.stages?.find((item) => item.value === stage.value);
    return {
      ...stage,
      label: remoteStage?.label || stage.label,
    };
  });

  const statuses = LOCAL_STATUS_CATALOG.statuses.map((status) => {
    const remoteStatus = remote.statuses?.find((item) => item.value === status.value);
    if (!remoteStatus) return status;
    return {
      value: status.value,
      label: remoteStatus.label || status.label,
      stage: remoteStatus.stage && isClientStage(remoteStatus.stage) ? remoteStatus.stage : status.stage,
      description: remoteStatus.description || status.description,
      flag:
        remoteStatus.flag !== undefined && VALID_FLAGS.includes(remoteStatus.flag)
          ? remoteStatus.flag
          : status.flag,
      comment_required:
        typeof remoteStatus.comment_required === 'boolean'
          ? remoteStatus.comment_required
          : status.comment_required,
    };
  });

  const transitions: Record<string, ClientStatus[]> = { ...ALLOWED_TRANSITIONS };
  if (remote.transitions) {
    for (const [from, targets] of Object.entries(remote.transitions)) {
      if (!isClientStatus(from) || !Array.isArray(targets)) continue;
      transitions[from] = targets.filter((target): target is ClientStatus => isClientStatus(target));
    }
  }

  return { stages, statuses, transitions };
}
