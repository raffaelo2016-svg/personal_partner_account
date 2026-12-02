import apiClient from './client';
import type { RemoteClientStatusCatalog } from '../data/clientStatuses';

/**
 * GET /api/admin/client-statuses — справочник статусов для админки.
 * Локальный каталог в data/clientStatuses.ts остаётся fallback, пока
 * эндпоинт не поднят на бэкенде.
 */
export async function fetchAdminClientStatuses(): Promise<RemoteClientStatusCatalog> {
  const res = await apiClient.get<RemoteClientStatusCatalog>('/admin/client-statuses');
  return res.data;
}
