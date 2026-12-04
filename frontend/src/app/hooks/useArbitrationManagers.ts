import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createArbitrationManager,
  deleteArbitrationManager,
  fetchArbitrationManagers,
  restoreArbitrationManager,
  updateArbitrationManager,
  type ArbitrationManagerPayload,
} from '../api/arbitrationManagers';

/** Справочник АУ. Без includeArchived — только те, кого можно выбрать в карточке. */
export function useArbitrationManagers(includeArchived = false, enabled = true) {
  return useQuery({
    queryKey: ['arbitrationManagers', includeArchived],
    queryFn: () => fetchArbitrationManagers(includeArchived),
    enabled,
  });
}

function useInvalidateManagers() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ['arbitrationManagers'] });
    // В карточках и списке клиентов ФИО управляющего приходит вместе с клиентом.
    queryClient.invalidateQueries({ queryKey: ['adminClients'] });
    queryClient.invalidateQueries({ queryKey: ['adminClient'] });
  };
}

export function useCreateArbitrationManager() {
  const invalidate = useInvalidateManagers();
  return useMutation({
    mutationFn: (payload: ArbitrationManagerPayload) => createArbitrationManager(payload),
    onSuccess: invalidate,
  });
}

export function useUpdateArbitrationManager() {
  const invalidate = useInvalidateManagers();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<ArbitrationManagerPayload> }) =>
      updateArbitrationManager(id, payload),
    onSuccess: invalidate,
  });
}

export function useDeleteArbitrationManager() {
  const invalidate = useInvalidateManagers();
  return useMutation({
    mutationFn: (id: string) => deleteArbitrationManager(id),
    onSuccess: invalidate,
  });
}

export function useRestoreArbitrationManager() {
  const invalidate = useInvalidateManagers();
  return useMutation({
    mutationFn: (id: string) => restoreArbitrationManager(id),
    onSuccess: invalidate,
  });
}
