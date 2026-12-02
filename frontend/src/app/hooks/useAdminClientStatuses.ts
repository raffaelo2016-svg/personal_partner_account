import { useQuery } from '@tanstack/react-query';
import { fetchAdminClientStatuses } from '../api/adminClientStatuses';

/**
 * Справочник статусов из API. Если эндпоинт ещё не поднят, данные не приходят,
 * и экраны используют локальный каталог (resolveStatusCatalog).
 */
export function useAdminClientStatuses() {
  return useQuery({
    queryKey: ['adminClientStatuses'],
    queryFn: fetchAdminClientStatuses,
    staleTime: 10 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    // Справочник — вспомогательные данные: если эндпоинт ещё не поднят,
    // молча используем локальный каталог и не показываем общий тост ошибки.
    meta: { silent: true },
  });
}
