import apiClient from './client';

export interface ArbitrationManager {
  id: string;
  full_name: string;
  sro: string | null;
  phone: string | null;
  email: string | null;
  is_archived: boolean;
  /** Сколько клиентов закреплено за управляющим. */
  clients_count: number;
  created_at: string;
  updated_at: string;
}

export interface ArbitrationManagerPayload {
  full_name: string;
  sro?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface ArbitrationManagerDeleteResult {
  id: string;
  action: 'deleted' | 'archived';
  clients_count: number;
}

export async function fetchArbitrationManagers(includeArchived = false): Promise<ArbitrationManager[]> {
  const { data } = await apiClient.get<ArbitrationManager[]>('/admin/arbitration-managers', {
    params: includeArchived ? { include_archived: true } : undefined,
  });
  return data;
}

export async function createArbitrationManager(payload: ArbitrationManagerPayload): Promise<ArbitrationManager> {
  const { data } = await apiClient.post<ArbitrationManager>('/admin/arbitration-managers', payload);
  return data;
}

export async function updateArbitrationManager(
  id: string,
  payload: Partial<ArbitrationManagerPayload>,
): Promise<ArbitrationManager> {
  const { data } = await apiClient.patch<ArbitrationManager>(`/admin/arbitration-managers/${id}`, payload);
  return data;
}

export async function restoreArbitrationManager(id: string): Promise<ArbitrationManager> {
  const { data } = await apiClient.post<ArbitrationManager>(`/admin/arbitration-managers/${id}/restore`);
  return data;
}

/** Удаляет запись, а если за ней уже закреплены клиенты — отправляет в архив. */
export async function deleteArbitrationManager(id: string): Promise<ArbitrationManagerDeleteResult> {
  const { data } = await apiClient.delete<ArbitrationManagerDeleteResult>(`/admin/arbitration-managers/${id}`);
  return data;
}
