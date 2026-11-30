import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { toggleReaction, type ChatReaction } from '../api/chat';
import { getApiErrorMessage } from '../utils/apiError';

export interface ToggleReactionVariables {
  messageId: string;
  emoji: string;
}

/**
 * Общий для партнёрского и админского чата переключатель реакций.
 * Оптимистичное состояние накладывает вызывающий экран (через `applyReactionUpdate`),
 * здесь сервер подтверждает результат, а при ошибке кэш сообщений перечитывается.
 */
export function useToggleChatReaction(
  applyReactionUpdate: (messageId: string, reactions: ChatReaction[]) => void,
  messagesQueryPrefix: string,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ messageId, emoji }: ToggleReactionVariables) => toggleReaction(messageId, emoji),
    onSuccess: (data) => {
      applyReactionUpdate(data.message_id, data.reactions);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, 'Не удалось поставить реакцию. Попробуйте ещё раз.'));
      void queryClient.invalidateQueries({ queryKey: [messagesQueryPrefix] });
    },
  });
}
