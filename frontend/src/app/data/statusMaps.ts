// Совместимый фасад: подписи и цвета статусов клиента живут в clientStatuses.ts.
// Имена экспортов сохранены, чтобы старые импорты продолжали работать.

export {
  STATUS_LABELS,
  STATUS_BADGE_CLASSES as STATUS_BADGE_COLORS,
  STATUS_DOT_CLASSES as STATUS_DOT_COLORS,
  getStatusLabel,
} from './clientStatuses';

export {
  getStatusBadgeClass as getStatusBadgeColor,
  getStatusDotClass as getStatusDotColor,
} from './clientStatuses';

export const PARTNER_STATUS_LABELS: Record<string, string> = {
  pending: 'На проверке',
  active: 'Активный',
  blocked: 'Заблокирован',
};

export const PARTNER_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  active: 'bg-green-100 text-green-700 border-green-200',
  blocked: 'bg-red-100 text-red-700 border-red-200',
};
