import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Download,
  Loader2,
  Search,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useInfiniteAdminClients } from '../hooks/useClients';
import { fetchPartners } from '../api/partners';
import { exportAdminClients } from '../api/clients';
import { useIntersectionObserver } from '../hooks/useIntersectionObserver';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STATUS_BADGE_BORDERED,
  STATUS_OPTIONS,
  STATUS_STAGE,
  getStatusLabel,
  type ClientStatus,
} from '../data/clientStatuses';
import { formatDateShort } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import CaseArbitrLink from '../components/CaseArbitrLink';
import StatusStageChip from '../components/StatusStageChip';

const NUMBER_FORMATTER = new Intl.NumberFormat('ru-RU');

export default function AdminCaseList() {
  const tz = useTimezone();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get('status') ?? '';
  const partnerParam = searchParams.get('partner') ?? '';
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const filters = useMemo(
    () => ({
      search: search.trim() || undefined,
      status: statusParam || undefined,
      partner_id: partnerParam || undefined,
    }),
    [search, statusParam, partnerParam],
  );

  const { data: partnersPage } = useQuery({
    queryKey: ['admin', 'partners', 'filter-options'],
    queryFn: () => fetchPartners({ page_size: 200 }),
    staleTime: 5 * 60_000,
  });
  const partners = partnersPage?.items ?? [];

  const {
    data: pages,
    isLoading,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteAdminClients(filters);

  const loadMore = useCallback(() => {
    if (hasNextPage) fetchNextPage();
  }, [hasNextPage, fetchNextPage]);
  const sentinelRef = useIntersectionObserver(loadMore, !!hasNextPage && !isFetchingNextPage);

  const clients = useMemo(() => pages?.pages.flatMap((p) => p.items) ?? [], [pages]);
  const total = pages?.pages[0]?.total ?? 0;

  const currentStatus = statusParam as ClientStatus | '';
  const statusLabel = currentStatus ? getStatusLabel(currentStatus) : 'Все статусы';

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const setStatus = (value: string) => updateParam('status', value);
  const setPartner = (value: string) => updateParam('partner', value);
  const activeFilters = (statusParam ? 1 : 0) + (partnerParam ? 1 : 0);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const blob = await exportAdminClients(filters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `clients_${new Date().toISOString().slice(0, 10)}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  const statusGroups = STAGE_ORDER
    .map((stage) => ({
      label: STAGE_LABELS[stage],
      options: STATUS_OPTIONS.filter((option) => STATUS_STAGE[option.value] === stage),
    }))
    .filter((group) => group.options.length > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-gray-400 mb-1">
            <Link to="/admin/cases" className="hover:text-blue-600 inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" />
              Дела
            </Link>
            <span>/</span>
            <span className="text-gray-500">{statusLabel}</span>
          </div>
          <h1 className="text-3xl font-semibold text-gray-900">{statusLabel}</h1>
          <p className="text-gray-600 mt-2">
            {NUMBER_FORMATTER.format(total)} дел. Откройте карточку, чтобы посмотреть детали.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={isExporting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {isExporting ? 'Готовим файл…' : 'Выгрузить в Excel'}
          </button>
          <Link
            to="/admin/cases"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
          >
            К сводке по статусам
          </Link>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="p-4 flex flex-wrap gap-3">
          <div className="flex-1 min-w-[240px] relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Клиент, номер дела, регион, партнёр"
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`flex items-center gap-2 px-4 py-2 border rounded-lg text-sm transition-colors ${
              showFilters
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'border-gray-300 text-gray-700 hover:bg-gray-50'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            Фильтры
            {activeFilters > 0 && (
              <span className="ml-1 bg-blue-600 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center">
                {activeFilters}
              </span>
            )}
          </button>
        </div>

        {showFilters && (
          <div className="px-4 pb-4 border-t border-gray-100 pt-4">
            <label className="block text-xs font-medium text-gray-700 mb-1">Статус</label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Статус</label>
                <select
                  value={statusParam}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Все статусы</option>
                  {statusGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Партнёр</label>
                <select
                  value={partnerParam}
                  onChange={(e) => setPartner(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Все партнёры</option>
                  {partners.map((partner) => (
                    <option key={partner.id} value={partner.id}>
                      {partner.company_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center gap-2 text-sm text-gray-600">
          <Users className="w-4 h-4 text-gray-400" />
          Список дел
          <span className="text-gray-400">·</span>
          <span className="font-medium text-gray-900">{NUMBER_FORMATTER.format(total)}</span>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-gray-500">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Загружаем дела…
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {clients.map((client) => {
              const status = client.status as ClientStatus;
              const badge =
                STATUS_BADGE_BORDERED[status] ?? 'bg-gray-100 text-gray-700 border-gray-200';
              return (
                <Link
                  key={client.id}
                  to={`/admin/clients/${client.id}`}
                  className="flex items-center gap-4 px-5 py-3 hover:bg-gray-50"
                >
                  <div className="min-w-[220px]">
                    <div className="font-medium text-gray-900">{client.full_name}</div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      {client.partner_name ?? 'Без партнёра'}
                    </div>
                  </div>
                  <div className="min-w-[180px] text-sm text-gray-600">
                    {client.case_number ? (
                      <CaseArbitrLink caseNumber={client.case_number} />
                    ) : (
                      <span className="text-gray-400">Номер дела не указан</span>
                    )}
                  </div>
                  <div className="min-w-[150px] text-sm text-gray-600 truncate">
                    {client.region || 'Регион не указан'}
                  </div>
                  <span className="flex min-w-[120px] flex-col items-start gap-1">
                    <StatusStageChip status={client.status} />
                    <span className={`text-xs px-2 py-1 rounded-md border ${badge}`}>
                      {getStatusLabel(client.status)}
                    </span>
                  </span>
                  <div className="ml-auto text-xs text-gray-400 whitespace-nowrap">
                    обновлено {formatDateShort(client.updated_at, tz)}
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-300" />
                </Link>
              );
            })}

            {!clients.length && !isLoading && (
              <div className="py-16 text-center text-sm text-gray-500">
                Ничего не найдено. Измените фильтр или поиск.
              </div>
            )}
          </div>
        )}

        {hasNextPage && (
          <div ref={sentinelRef} className="py-4 text-center text-sm text-gray-500">
            {isFetchingNextPage ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Загружаем ещё…
              </span>
            ) : (
              <button
                type="button"
                onClick={loadMore}
                className="inline-flex items-center gap-1 text-blue-600 hover:underline"
              >
                Показать ещё <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
