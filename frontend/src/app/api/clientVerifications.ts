import apiClient from './client';
import type { ClientData, DocumentPreparationMode } from './clients';

export interface VerificationSummary {
  total: number;
  checked: number;
  unchecked: number;
}

export interface VerificationQueue extends VerificationSummary {
  items: ClientData[];
}

export interface VerificationQueueFilters {
  search?: string;
  status?: string;
  sort?: 'oldest' | 'newest';
  limit?: number;
  offset?: number;
}

export async function fetchVerificationQueue(
  filters: VerificationQueueFilters = {},
): Promise<VerificationQueue> {
  const params: Record<string, string | number> = {};
  if (filters.search) params.search = filters.search;
  if (filters.status) params.status = filters.status;
  if (filters.sort) params.sort = filters.sort;
  if (filters.limit) params.limit = filters.limit;
  if (filters.offset) params.offset = filters.offset;
  const { data } = await apiClient.get<VerificationQueue>('/admin/client-verifications/queue', { params });
  return data;
}

export async function fetchVerificationSummary(
  filters: {
    search?: string;
    status?: string;
    stage?: string;
    partner_id?: string;
    category?: string;
    document_preparation_mode?: DocumentPreparationMode;
  } = {},
): Promise<VerificationSummary> {
  const params: Record<string, string> = {};
  if (filters.search) params.search = filters.search;
  if (filters.status) params.status = filters.status;
  if (filters.stage) params.stage = filters.stage;
  if (filters.partner_id) params.partner_id = filters.partner_id;
  if (filters.category) params.category = filters.category;
  if (filters.document_preparation_mode) {
    params.document_preparation_mode = filters.document_preparation_mode;
  }
  const { data } = await apiClient.get<VerificationSummary>('/admin/client-verifications/summary', {
    params,
  });
  return data;
}

export async function setClientVerification(
  clientId: string,
  payload: { checked: boolean; comment?: string | null },
): Promise<ClientData> {
  const { data } = await apiClient.patch<ClientData>(
    `/admin/client-verifications/${clientId}`,
    payload,
  );
  return data;
}
