import apiClient from './client';
import type { QuotePayload } from '../utils/quote';

export interface ChatRoomData {
  id: string;
  partner_id: string;
  type: string;
  created_at: string;
  last_message?: string | null;
  last_message_at?: string | null;
  unread_count: number;
  partner_name?: string | null;
  partner_avatar_url?: string | null;
  /** Ответственный за партнёра — для панели суперадмина. */
  manager_name?: string | null;
}

/** Сводка реакций на одно сообщение: `me` — текущий пользователь уже поставил её. */
export interface ChatReaction {
  emoji: string;
  count: number;
  me: boolean;
}

export interface ChatMessageReactionsResponse {
  message_id: string;
  reactions: ChatReaction[];
}

/** Цитата в сообщении: ответ на фрагмент текста или на файл. */
export interface ChatMessageReply {
  message_id: string | null;
  author_name: string | null;
  snippet: string | null;
  selection_start: number | null;
  selection_end: number | null;
  attachment_filename?: string | null;
  deleted: boolean;
}

export interface ChatMessageData {
  id: string;
  room_id: string;
  sender_id?: string | null;
  sender_type: string;
  sender_name?: string | null;
  sender_avatar_url?: string | null;
  text: string;
  delivery_status: 'sent' | 'delivered' | 'read' | 'failed';
  bitrix_sync_status: 'not_scheduled' | 'pending' | 'processing' | 'synced' | 'failed';
  bitrix_sync_error_code?: string | null;
  bitrix_message_id?: string | null;
  attachment_url?: string | null;
  attachment_filename?: string | null;
  attachment_size?: number | null;
  attachment_mime_type?: string | null;
  /** Агрегированные реакции, отсортированные бэкендом. */
  reactions: ChatReaction[];
  /** Цитата, если сообщение отвечает на фрагмент. */
  reply?: ChatMessageReply | null;
  created_at: string;
}

/** Ответ поиска по переписке: страница совпадений и их число по всей комнате. */
export interface ChatMessageSearchData {
  query: string;
  total: number;
  items: ChatMessageData[];
}

export interface ChatMessageEventData {
  id: string;
  room_id: string;
  chat_message_id?: string | null;
  bitrix_message_id: string;
  event_type: 'updated' | 'deleted';
  actor_id?: string | null;
  event_at: string;
  created_at: string;
}

/**
 * Тело запроса «сообщение с файлом и цитатой».
 *
 * Цитата и файл едут одним multipart-запросом: на сервере это одно
 * сообщение, а не два.
 */
export function chatAttachmentFormData(text: string, file: File, reply?: QuotePayload): FormData {
  const formData = new FormData();
  formData.append('text', text);
  formData.append('file', file);
  if (reply) {
    formData.append('reply_message_id', reply.message_id);
    formData.append('reply_snippet', reply.snippet);
    if (reply.selection_start !== null) formData.append('reply_selection_start', String(reply.selection_start));
    if (reply.selection_end !== null) formData.append('reply_selection_end', String(reply.selection_end));
  }
  return formData;
}

export async function fetchChatRooms(): Promise<ChatRoomData[]> {
  const res = await apiClient.get<ChatRoomData[]>('/chat/rooms');
  return res.data;
}

export async function fetchChatMessages(
  roomId: string,
  params: { limit?: number; before?: string } = {},
): Promise<ChatMessageData[]> {
  const res = await apiClient.get<ChatMessageData[]>(`/chat/rooms/${roomId}/messages`, { params });
  return res.data;
}

/** Поиск по переписке комнаты: текст сообщений и названия файлов. */
export async function searchChatMessages(
  roomId: string,
  query: string,
  params: { limit?: number; offset?: number } = {},
): Promise<ChatMessageSearchData> {
  const res = await apiClient.get<ChatMessageSearchData>(`/chat/rooms/${roomId}/search`, {
    params: { q: query, ...params },
  });
  return res.data;
}

export async function sendChatMessage(
  roomId: string,
  text: string,
  reply?: QuotePayload,
): Promise<ChatMessageData> {
  const res = await apiClient.post<ChatMessageData>(`/chat/rooms/${roomId}/messages`, {
    text,
    ...(reply ? { reply } : {}),
  });
  return res.data;
}

/** Переключает реакцию: добавляет, если её нет, и снимает, если уже стоит. */
export async function toggleReaction(
  messageId: string,
  emoji: string,
): Promise<ChatMessageReactionsResponse> {
  const res = await apiClient.post<ChatMessageReactionsResponse>(
    `/chat/messages/${messageId}/reactions`,
    { emoji },
  );
  return res.data;
}

export async function sendChatAttachment(
  roomId: string,
  text: string,
  file: File,
  reply?: QuotePayload,
): Promise<ChatMessageData> {
  const res = await apiClient.post<ChatMessageData>(`/chat/rooms/${roomId}/attachments`, chatAttachmentFormData(text, file, reply), {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
}

export async function fetchPartnerUnreadCount(): Promise<number> {
  const res = await apiClient.get<{ unread_count: number }>('/chat/unread-count');
  return res.data.unread_count;
}

export async function fetchAdminChatRooms(search?: string, roomType: 'admin' | 'tech_support' = 'admin'): Promise<ChatRoomData[]> {
  const res = await apiClient.get<ChatRoomData[]>('/admin/chat/rooms', { params: { ...(search ? { search } : {}), room_type: roomType } });
  return res.data;
}

export async function fetchAdminChatMessages(
  roomId: string,
  params: { limit?: number; before?: string } = {},
): Promise<ChatMessageData[]> {
  const res = await apiClient.get<ChatMessageData[]>(`/admin/chat/rooms/${roomId}/messages`, { params });
  return res.data;
}

export async function fetchAdminChatMessageEvents(roomId: string): Promise<ChatMessageEventData[]> {
  const res = await apiClient.get<ChatMessageEventData[]>(`/admin/chat/rooms/${roomId}/events`);
  return res.data;
}

/** Поиск по переписке комнаты в админке. */
export async function searchAdminChatMessages(
  roomId: string,
  query: string,
  params: { limit?: number; offset?: number } = {},
): Promise<ChatMessageSearchData> {
  const res = await apiClient.get<ChatMessageSearchData>(`/admin/chat/rooms/${roomId}/search`, {
    params: { q: query, ...params },
  });
  return res.data;
}

export async function sendAdminChatMessage(
  roomId: string,
  text: string,
  reply?: QuotePayload,
): Promise<ChatMessageData> {
  const res = await apiClient.post<ChatMessageData>(`/admin/chat/rooms/${roomId}/messages`, {
    text,
    ...(reply ? { reply } : {}),
  });
  return res.data;
}

export async function sendAdminChatAttachment(
  roomId: string,
  text: string,
  file: File,
  reply?: QuotePayload,
): Promise<ChatMessageData> {
  const res = await apiClient.post<ChatMessageData>(`/admin/chat/rooms/${roomId}/attachments`, chatAttachmentFormData(text, file, reply), {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
}

export async function fetchAdminUnreadCount(): Promise<number> {
  const res = await apiClient.get<{ unread_count: number }>('/admin/chat/unread-count');
  return res.data.unread_count;
}

export async function deleteAdminChatMessage(roomId: string, messageId: string): Promise<void> {
  await apiClient.delete(`/admin/chat/rooms/${roomId}/messages/${messageId}`);
}

/**
 * Скачивает файл из сообщения чата.
 *
 * Обычная ссылка <a href> здесь не работает: адрес API требует заголовок
 * Authorization, и браузер откроет его без токена и получит 401. Поэтому
 * забираем файл через apiClient и сохраняем сами, под исходным именем.
 */
export async function downloadChatAttachment(
  messageId: string,
  filename: string,
  { admin = false }: { admin?: boolean } = {},
): Promise<void> {
  const url = `${admin ? '/admin/chat' : '/chat'}/messages/${messageId}/attachment`;
  const response = await apiClient.get<Blob>(url, { responseType: 'blob' });
  const objectUrl = URL.createObjectURL(response.data);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename || 'document';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
