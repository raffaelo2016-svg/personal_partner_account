import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClientData, DocumentPreparationMode } from '../api/clients';
import {
  fetchVerificationQueue,
  fetchVerificationSummary,
  setClientVerification,
  type VerificationQueueFilters,
} from '../api/clientVerifications';

export function useClientVerificationQueue(
  filters: VerificationQueueFilters,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ['adminClientVerificationQueue', filters],
    queryFn: () => fetchVerificationQueue(filters),
    enabled: options.enabled ?? true,
  });
}

export function useClientVerificationSummary(
  filters: {
    search?: string;
    status?: string;
    stage?: string;
    partner_id?: string;
    category?: string;
    document_preparation_mode?: DocumentPreparationMode;
  },
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ['adminClientVerificationSummary', filters],
    queryFn: () => fetchVerificationSummary(filters),
    enabled: options.enabled ?? true,
  });
}

export function useSetClientVerification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      clientId,
      checked,
      comment,
    }: {
      clientId: string;
      checked: boolean;
      comment?: string | null;
    }) => setClientVerification(clientId, { checked, comment }),
    onSuccess: (updatedClient: ClientData, variables) => {
      queryClient.setQueryData(['adminClient', variables.clientId], updatedClient);
      queryClient.invalidateQueries({ queryKey: ['adminClients'] });
      queryClient.invalidateQueries({ queryKey: ['adminClientVerificationQueue'] });
      queryClient.invalidateQueries({ queryKey: ['adminClientVerificationSummary'] });
    },
  });
}
