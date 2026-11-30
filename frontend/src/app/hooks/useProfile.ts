import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteAvatar,
  getMyManager,
  getProfile,
  updateProfile,
  uploadAvatar,
  type ProfileUpdatePayload,
} from '@/app/api/profile';

export const PROFILE_QUERY_KEY = ['profile'] as const;
export const MANAGER_QUERY_KEY = ['profile', 'manager'] as const;

export function useMyProfile() {
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: getProfile,
    staleTime: 60_000,
  });
}

/** Персональный администратор — только для партнёра. */
export function useMyManager(enabled = true) {
  return useQuery({
    queryKey: MANAGER_QUERY_KEY,
    queryFn: getMyManager,
    enabled,
    staleTime: 60_000,
  });
}

export function useUpdateMyProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: ProfileUpdatePayload) => updateProfile(payload),
    onSuccess: (profile) => {
      queryClient.setQueryData(PROFILE_QUERY_KEY, profile);
      void queryClient.invalidateQueries({ queryKey: PROFILE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: MANAGER_QUERY_KEY });
    },
  });
}

export function useUploadAvatar() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (file: File) => uploadAvatar(file),
    onSuccess: (data) => {
      queryClient.setQueryData(PROFILE_QUERY_KEY, (previous) =>
        previous ? { ...previous, avatar_url: data.avatar_url } : previous,
      );
      void queryClient.invalidateQueries({ queryKey: PROFILE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: MANAGER_QUERY_KEY });
    },
  });
}

export function useDeleteAvatar() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => deleteAvatar(),
    onSuccess: () => {
      queryClient.setQueryData(PROFILE_QUERY_KEY, (previous) =>
        previous ? { ...previous, avatar_url: null } : previous,
      );
      void queryClient.invalidateQueries({ queryKey: PROFILE_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: MANAGER_QUERY_KEY });
    },
  });
}
