import type { QuotePayload } from '../utils/quote';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TaskFilters,
  TaskStatsFilters,
  TaskCreatePayload,
  TaskUpdatePayload,
  createTask,
  deleteTask,
  fetchTasks,
  fetchTaskStats,
  fetchTaskManagers,
  fetchUrgentTasks,
  fetchTask,
  fetchTaskMessages,
  fetchClientTaskFiles,
  uploadTaskFile,
  deleteTaskFile,
  sendTaskMessage,
  resendTaskMessage,
  reviewTask,
  updateTask,
  retryTaskBitrix,
  changeTaskStatus,
  type TaskReviewAction,
  type TaskStatusPayload,
} from '../api/tasks';

export function useTasks(filters: TaskFilters = {}) {
  return useQuery({
    queryKey: ['tasks', filters],
    queryFn: () => fetchTasks(filters),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useInfiniteTasks(filters: Omit<TaskFilters, 'page'> = {}) {
  return useInfiniteQuery({
    queryKey: ['tasks', 'infinite', filters],
    queryFn: ({ pageParam = 1 }) => fetchTasks({ ...filters, page: pageParam, page_size: 20 }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.pages ? lastPage.page + 1 : undefined,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: TaskCreatePayload) => createTask(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['taskStats'] });
      queryClient.invalidateQueries({ queryKey: ['urgentTasks'] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: TaskUpdatePayload }) => updateTask(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['taskStats'] });
      queryClient.invalidateQueries({ queryKey: ['urgentTasks'] });
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTask(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['taskStats'] });
      queryClient.invalidateQueries({ queryKey: ['urgentTasks'] });
    },
  });
}

export function useRetryTaskBitrix() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => retryTaskBitrix(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['urgentTasks'] });
      queryClient.invalidateQueries({ queryKey: ['bitrixAttention'] });
      queryClient.invalidateQueries({ queryKey: ['adminBitrixAttentionCount'] });
    },
  });
}

export function useTaskStats(params?: TaskStatsFilters) {
  return useQuery({
    queryKey: ['taskStats', params],
    queryFn: () => fetchTaskStats(params),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useTaskManagers(enabled = true) {
  return useQuery({
    queryKey: ['taskManagers'],
    queryFn: fetchTaskManagers,
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useUrgentTasks() {
  return useQuery({
    queryKey: ['urgentTasks'],
    queryFn: fetchUrgentTasks,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useTask(id: string | undefined) {
  return useQuery({
    queryKey: ['task', id],
    queryFn: () => fetchTask(id!),
    enabled: !!id,
    refetchInterval: 20_000,
  });
}

export function useTaskMessages(id: string | undefined) {
  return useQuery({
    queryKey: ['taskMessages', id],
    queryFn: () => fetchTaskMessages(id!),
    enabled: !!id,
    refetchInterval: 3_000,
    refetchIntervalInBackground: false,
  });
}

export function useClientTaskFiles(clientId: string | undefined) {
  return useQuery({
    queryKey: ['clientTaskFiles', clientId],
    queryFn: () => fetchClientTaskFiles(clientId!),
    enabled: !!clientId,
  });
}

export function useUploadTaskFile(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, onProgress }: { file: File; onProgress?: (percent: number) => void }) =>
      uploadTaskFile(taskId!, file, onProgress),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['task', taskId] });
      queryClient.invalidateQueries({ queryKey: ['taskFiles', taskId] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['clientTaskFiles'] });
    },
  });
}

export function useDeleteTaskFile(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) => deleteTaskFile(taskId!, fileId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['task', taskId] });
      queryClient.invalidateQueries({ queryKey: ['taskFiles', taskId] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['clientTaskFiles'] });
    },
  });
}

export function useSendTaskMessage(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { text: string; reply?: QuotePayload }) =>
      sendTaskMessage(taskId!, input.text, input.reply),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['taskMessages', taskId] });
      queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    },
  });
}

export function useResendTaskMessage(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => resendTaskMessage(taskId!, messageId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['taskMessages', taskId] });
    },
  });
}

export function useTaskReview(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: TaskReviewAction) => reviewTask(taskId!, action),
    onSuccess: (data) => {
      queryClient.setQueryData(['task', taskId], data);
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['taskStats'] });
      queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    },
  });
}

/** Действие партнёра по задаче из Битрикса: в работу, выполнено или отклонено. */
export function useChangeTaskStatus(taskId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: TaskStatusPayload) => changeTaskStatus(taskId!, payload),
    onSuccess: (data) => {
      queryClient.setQueryData(['task', taskId], data);
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['taskStats'] });
      queryClient.invalidateQueries({ queryKey: ['urgentTasks'] });
      queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    },
  });
}
