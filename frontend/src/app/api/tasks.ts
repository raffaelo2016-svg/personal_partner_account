import apiClient from './client';
import type { QuotePayload } from '../utils/quote';
import type { BitrixSyncStatus } from './clients';

/** Кабинетная задача или задача, пришедшая из Битрикс24 через шлюз. */
export type TaskOrigin = 'cabinet' | 'bitrix_gateway';

export type TaskStatus = 'pending' | 'in_progress' | 'review' | 'completed' | 'rejected' | 'overdue';

/** Статус задачи в терминах шлюза Битрикс24. */
export type TaskBitrixStatus = 'new' | 'in_progress' | 'done' | 'rejected';

export interface TaskData {
  id: string;
  client_id: string | null;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: string;
  assigned_to: string;
  created_by: string;
  due_date: string | null;
  due_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
  client_name?: string | null;
  partner_id?: string | null;
  partner_name?: string | null;
  /** Персональный администратор партнёра — ответственный за задачу. */
  manager_id?: string | null;
  manager_name?: string | null;
  bitrix_sync_status: BitrixSyncStatus;
  bitrix_sync_error_code?: string | null;
  bitrix_task_id?: string | null;
  bitrix_sync_requested_at?: string | null;
  bitrix_synced_at?: string | null;
  review_requested_at?: string | null;
  review_requested_by?: string | null;
  files_count?: number;
  messages_count?: number;
  unread_count?: number;
  /** Происхождение задачи: «cabinet» — создана в кабинете, «bitrix_gateway» — пришла из Битрикса. */
  origin: TaskOrigin;
  /** Кто поставил задачу в Битриксе (для карточек из Битрикса). */
  bitrix_author_name?: string | null;
  /** Клиент из Битрикса, если локальная карточка клиента не привязана. */
  bitrix_client_name?: string | null;
  bitrix_status?: TaskBitrixStatus | null;
  /** Причина отклонения задачи партнёром. */
  reject_reason?: string | null;
  /** Когда статус задачи последний раз менялся (в кабинете или в Битриксе). */
  status_changed_at?: string | null;
}

export interface TaskClientBrief {
  id: string;
  full_name: string;
  case_number: string | null;
  status: string;
  phone: string | null;
  arbitrage_court: string | null;
}

export interface TaskFileData {
  id: string;
  task_id: string;
  client_id: string | null;
  original_name: string;
  size: number;
  mime_type: string;
  created_at: string;
  uploader_id: string;
  uploader_name: string;
  can_delete: boolean;
  download_url: string;
  task_title?: string | null;
}

/** Цитата в обсуждении задачи. В Битрикс24 не уходит. */
export interface TaskMessageReply {
  message_id: string | null;
  author_name: string | null;
  snippet: string | null;
  selection_start: number | null;
  selection_end: number | null;
  deleted: boolean;
}

export interface TaskMessageData {
  id: string;
  task_id: string;
  author_id: string | null;
  author_name: string;
  author_role: string;
  text: string;
  created_at: string;
  is_mine: boolean;
  /** Доставка в чат задачи Битрикс24: synced, pending, failed, not_scheduled. */
  bitrix_sync_status: string;
  bitrix_sync_error_code: string | null;
  /** Цитата, если сообщение отвечает на фрагмент. */
  reply?: TaskMessageReply | null;
}

export interface TaskEventData {
  id: string;
  type: string;
  actor_name: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

/** Строка списка «Чаты задач»: задача и её последнее сообщение. */
export interface TaskChatData {
  task_id: string;
  title: string;
  status: TaskStatus;
  partner_name: string | null;
  client_name: string | null;
  last_message: string;
  last_message_author: string;
  last_message_at: string;
  last_message_is_mine: boolean;
  unread_count: number;
}

export interface TaskPermissions {
  is_admin: boolean;
  can_edit: boolean;
  can_upload: boolean;
  can_request_review: boolean;
  can_approve: boolean;
  can_return: boolean;
  can_delete_task: boolean;
  /** Задача из Битрикса: партнёр может менять только статус. */
  can_change_status: boolean;
}

export interface TaskDetailData extends TaskData {
  client: TaskClientBrief | null;
  files: TaskFileData[];
  messages: TaskMessageData[];
  events: TaskEventData[];
  permissions: TaskPermissions;
}

export type TaskReviewAction = 'request' | 'approve' | 'return';

/** Действие партнёра по задаче от ЮРИТЕХ. */
export type TaskPartnerAction = 'in_progress' | 'done' | 'rejected';

export interface TaskStatusPayload {
  status: TaskPartnerAction;
  /** Обязателен при status === 'rejected' (иначе бэкенд отвечает 422). */
  reject_reason?: string;
}

export interface TaskFilters {
  status?: string;
  priority?: string;
  assigned_to?: string;
  client_id?: string;
  search?: string;
  /** Фильтр задач по ответственному администратору партнёра. */
  manager_id?: string;
  /** Задачи партнёров, за которыми ещё не закреплён администратор. */
  unassigned?: boolean;
  page?: number;
  page_size?: number;
}

export interface TaskManager {
  id: string;
  name: string;
  partners_count: number;
}

export interface TaskStatsFilters {
  assigned_to?: string;
  manager_id?: string;
  unassigned?: boolean;
}

export interface TaskCreatePayload {
  client_id?: string | null;
  partner_id?: string;
  title: string;
  description?: string;
  priority?: string;
  assigned_to?: string;
  due_date?: string | null;
  due_at?: string | null;
}

export interface TaskUpdatePayload {
  title?: string;
  description?: string;
  status?: string;
  priority?: string;
  assigned_to?: string;
  due_date?: string | null;
  due_at?: string | null;
}

export interface TaskStats {
  total: number;
  pending: number;
  in_progress: number;
  review?: number;
  completed: number;
  rejected: number;
  overdue: number;
  completion_percent: number;
}

export interface PaginatedTasks {
  items: TaskData[];
  total: number;
  page: number;
  pages: number;
  page_size: number;
}

export async function fetchTasks(filters: TaskFilters = {}): Promise<PaginatedTasks> {
  const res = await apiClient.get<PaginatedTasks>('/tasks', { params: filters });
  return res.data;
}

export async function createTask(data: TaskCreatePayload): Promise<TaskData> {
  const res = await apiClient.post<TaskData>('/tasks', data);
  return res.data;
}

export async function updateTask(id: string, data: TaskUpdatePayload): Promise<TaskData> {
  const res = await apiClient.put<TaskData>(`/tasks/${id}`, data);
  return res.data;
}

export async function deleteTask(id: string): Promise<void> {
  await apiClient.delete(`/tasks/${id}`);
}

export async function retryTaskBitrix(id: string): Promise<TaskData> {
  const res = await apiClient.post<TaskData>(`/tasks/${id}/bitrix/retry`);
  return res.data;
}

/**
 * Приводит download_url из ответа API к адресу, который axios дополнит baseURL.
 *
 * Бэкенд отдаёт путь вместе с префиксом API (/api/v1/tasks/.../download),
 * а baseURL уже содержит этот префикс, поэтому общую часть убираем —
 * иначе получится /api/v1/api/v1/tasks/....
 */
function taskFileRequestUrl(file: TaskFileData): string {
  const raw = file.download_url;
  const base = apiClient.defaults.baseURL || '';
  const basePath = /^https?:\/\//.test(base) ? new URL(base).pathname : base;
  const prefix = basePath.replace(/\/+$/, '');
  if (prefix && raw.startsWith(`${prefix}/`)) {
    return raw.slice(prefix.length);
  }
  return raw;
}

/**
 * Скачивает файл задачи с токеном авторизации.
 *
 * Обычная ссылка <a href> для этого не годится: браузер открывает адрес API
 * в новой вкладке без заголовка Authorization, и сервер отвечает
 * 401 «Not authenticated». Поэтому забираем файл через apiClient и сохраняем сами.
 */
export async function downloadTaskFile(file: TaskFileData): Promise<void> {
  const response = await apiClient.get<Blob>(taskFileRequestUrl(file), { responseType: 'blob' });
  const objectUrl = URL.createObjectURL(response.data);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.original_name || 'document';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function fetchTask(id: string): Promise<TaskDetailData> {
  const res = await apiClient.get<TaskDetailData>(`/tasks/${id}`);
  return res.data;
}

export async function fetchTaskFiles(id: string): Promise<TaskFileData[]> {
  const res = await apiClient.get<TaskFileData[]>(`/tasks/${id}/files`);
  return res.data;
}

export async function uploadTaskFile(
  taskId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<TaskFileData> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiClient.post<TaskFileData>(`/tasks/${taskId}/files`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (event) => {
      if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
    },
  });
  return res.data;
}

export async function deleteTaskFile(taskId: string, fileId: string): Promise<void> {
  await apiClient.delete(`/tasks/${taskId}/files/${fileId}`);
}

export async function fetchTaskMessages(id: string): Promise<TaskMessageData[]> {
  const res = await apiClient.get<TaskMessageData[]>(`/tasks/${id}/messages`);
  return res.data;
}

export const TASK_CHAT_PAGE_SIZE = 50;

export async function markAllTaskChatsRead(): Promise<void> {
  await apiClient.post('/tasks/task-chats/read-all');
}

export async function fetchTaskChats(search?: string, unreadOnly = false, offset = 0): Promise<TaskChatData[]> {
  const res = await apiClient.get<TaskChatData[]>('/tasks/task-chats', {
    params: { search, unread_only: unreadOnly, offset, limit: TASK_CHAT_PAGE_SIZE },
  });
  return res.data;
}

export async function sendTaskMessage(
  id: string,
  text: string,
  reply?: QuotePayload,
): Promise<TaskMessageData> {
  const res = await apiClient.post<TaskMessageData>(`/tasks/${id}/messages`, {
    text,
    ...(reply ? { reply } : {}),
  });
  return res.data;
}

export async function resendTaskMessage(
  taskId: string,
  messageId: string,
): Promise<TaskMessageData> {
  const res = await apiClient.post<TaskMessageData>(
    `/tasks/${taskId}/messages/${messageId}/resend`,
  );
  return res.data;
}

export async function reviewTask(id: string, action: TaskReviewAction): Promise<TaskDetailData> {
  const res = await apiClient.post<TaskDetailData>(`/tasks/${id}/review`, { action });
  return res.data;
}

/** Действие партнёра по задаче от ЮРИТЕХ: в работу, выполнено или отклонено. */
export async function changeTaskStatus(
  id: string,
  payload: TaskStatusPayload,
): Promise<TaskDetailData> {
  const res = await apiClient.post<TaskDetailData>(`/tasks/${id}/status`, payload);
  return res.data;
}

export async function fetchClientTaskFiles(clientId: string): Promise<TaskFileData[]> {
  const res = await apiClient.get<TaskFileData[]>(`/tasks/client-files/${clientId}`);
  return res.data;
}

export async function fetchTaskStats(params?: TaskStatsFilters): Promise<TaskStats> {
  const res = await apiClient.get<TaskStats>('/tasks/stats', { params });
  return res.data;
}

/** Ответственные администраторы, за которыми закреплены партнёры. */
export async function fetchTaskManagers(): Promise<TaskManager[]> {
  const res = await apiClient.get<TaskManager[]>('/tasks/managers');
  return res.data;
}

export async function fetchUrgentTasks(): Promise<TaskData[]> {
  const res = await apiClient.get<TaskData[]>('/tasks/urgent');
  return res.data;
}
