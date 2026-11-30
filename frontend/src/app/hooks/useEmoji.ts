import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteEmoji,
  fetchAdminEmojis,
  fetchEmojiCatalog,
  updateEmoji,
  uploadEmoji,
  type EmojiItem,
  type EmojiUpdatePayload,
  type EmojiUploadPayload,
} from '@/app/api/emoji';

export const EMOJI_CATALOG_QUERY_KEY = ['emoji', 'catalog'] as const;
export const ADMIN_EMOJI_QUERY_KEY = ['admin', 'emoji'] as const;

/** Каталог для чата: только активные эмодзи. */
export function useEmojiCatalog() {
  return useQuery({
    queryKey: EMOJI_CATALOG_QUERY_KEY,
    queryFn: fetchEmojiCatalog,
    staleTime: 5 * 60_000,
  });
}

/** Каталог, разложенный по коду — для renderChatText. */
export function useEmojiMap(): ReadonlyMap<string, EmojiItem> {
  const { data } = useEmojiCatalog();
  return useMemo(() => new Map((data ?? []).map((item) => [item.code, item])), [data]);
}

export function useAdminEmojis() {
  return useQuery({
    queryKey: ADMIN_EMOJI_QUERY_KEY,
    queryFn: fetchAdminEmojis,
    staleTime: 30_000,
  });
}

function useInvalidateEmoji() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: EMOJI_CATALOG_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ADMIN_EMOJI_QUERY_KEY });
  };
}

export function useUploadEmoji() {
  const invalidate = useInvalidateEmoji();
  return useMutation({
    mutationFn: (payload: EmojiUploadPayload) => uploadEmoji(payload),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateEmoji() {
  const invalidate = useInvalidateEmoji();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: EmojiUpdatePayload }) => updateEmoji(id, payload),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteEmoji() {
  const invalidate = useInvalidateEmoji();
  return useMutation({
    mutationFn: (id: string) => deleteEmoji(id),
    onSuccess: () => invalidate(),
  });
}
