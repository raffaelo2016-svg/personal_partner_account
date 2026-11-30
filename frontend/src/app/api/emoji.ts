import apiClient from './client';

/** Публичный элемент каталога: только активные эмодзи. */
export interface EmojiItem {
  id: string;
  code: string;
  name: string;
  /** Presigned URL (24 часа). */
  url: string;
}

/** Элемент админского списка: включает скрытые и служебные поля. */
export interface AdminEmojiItem extends EmojiItem {
  is_active: boolean;
  sort_order: number;
  size: number;
  mime_type: string;
  created_at: string;
}

export interface EmojiUploadPayload {
  file: File;
  name: string;
  /** Можно не передавать — бэкенд сгенерирует код из названия. */
  code?: string;
}

export interface EmojiUpdatePayload {
  name?: string;
  code?: string;
  is_active?: boolean;
  sort_order?: number;
}

export async function fetchEmojiCatalog(): Promise<EmojiItem[]> {
  const { data } = await apiClient.get<EmojiItem[]>('/emoji');
  return data;
}

export async function fetchAdminEmojis(): Promise<AdminEmojiItem[]> {
  const { data } = await apiClient.get<AdminEmojiItem[]>('/admin/emoji');
  return data;
}

export async function uploadEmoji(payload: EmojiUploadPayload): Promise<AdminEmojiItem> {
  const formData = new FormData();
  formData.append('file', payload.file);
  formData.append('name', payload.name);
  if (payload.code) formData.append('code', payload.code);
  const { data } = await apiClient.post<AdminEmojiItem>('/admin/emoji', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function updateEmoji(id: string, payload: EmojiUpdatePayload): Promise<AdminEmojiItem> {
  const { data } = await apiClient.patch<AdminEmojiItem>(`/admin/emoji/${id}`, payload);
  return data;
}

export async function deleteEmoji(id: string): Promise<void> {
  await apiClient.delete(`/admin/emoji/${id}`);
}
