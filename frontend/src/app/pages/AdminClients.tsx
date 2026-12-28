import {
  Search,
  Filter,
  Users,
  FileText,
  Plus,
  X,
  Calendar,
  Loader2,
  Download,
  CheckCircle2,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react';

import StatusStageChip from '../components/StatusStageChip';
import { useState, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useInfiniteAdminClients } from '../hooks/useClients';
import { useArbitrationManagers } from '../hooks/useArbitrationManagers';
import { useMe } from '../hooks/useAuth';
import {
  useClientVerificationSummary,
  useSetClientVerification,
} from '../hooks/useClientVerifications';
import { exportAdminClients, type DocumentPreparationMode } from '../api/clients';
import { useIntersectionObserver } from '../hooks/useIntersectionObserver';
import CustomSelect, { type SelectOptionGroup, type SelectTone } from '../components/ui/CustomSelect';
import { formatDateShort } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import CaseArbitrLink from '../components/CaseArbitrLink';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/app/utils/apiError';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STATUS_OPTIONS,
  STATUS_STAGE,
  getStatusBadgeClass,
  getStatusLabel,
  type ClientStage,
} from '../data/clientStatuses';

// Этап живёт в том же поле «Статус», что и статусы, поэтому он приходит с
// префиксом: коды «realization» и «completed» есть и у этапа, и у статуса.
const STAGE_FILTER_PREFIX = 'stage:';

// Область списка: по умолчанию «Без завершённых», чтобы в работе было видно
// только текущие дела.
type ClientScope = 'active' | 'all' | 'completed';
type PreparationFilter = 'all' | DocumentPreparationMode;

const SCOPE_OPTIONS: { value: ClientScope; label: string }[] = [
  { value: 'active', label: 'Без завершённых' },
  { value: 'all', label: 'Все клиенты' },
  { value: 'completed', label: 'Завершённые' },
];

const PREPARATION_OPTIONS: { value: PreparationFilter; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'uritech', label: 'Готовит ЮРИТЕХ' },
  { value: 'partner', label: 'Готовит партнёр' },
];

// Цвета этапов те же, что у чипов в таблице, чтобы фильтр читался знакомо.
const STAGE_TONE: Record<ClientStage, SelectTone> = {
  before_court: 'blue',
  court: 'purple',
  restructuring: 'teal',
  realization: 'amber',
  completed: 'red',
};

export default function AdminClients() {
  const tz = useTimezone();
  const [searchParams, setSearchParams] = useSearchParams();
  const partnerIdParam = searchParams.get('partner') || undefined;

  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterPreparation, setFilterPreparation] = useState<PreparationFilter>('all');
  const [filterManager, setFilterManager] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const verificationParam = (searchParams.get('verification') ?? '') as '' | 'checked' | 'unchecked';

  // Режим списка: по умолчанию скрываем завершённые дела — их видно по переключателю.
  const scopeParam = searchParams.get('category');
  const scope: ClientScope = scopeParam === 'all' || scopeParam === 'completed' ? scopeParam : 'active';

  const { data: me } = useMe();
  const canVerify = me?.role === 'super_admin' || !!me?.can_verify_clients;
  const setVerificationMutation = useSetClientVerification();

  // В списке «Статус» можно выбрать либо конкретный статус, либо весь этап.
  const selectedStage = filterStatus.startsWith(STAGE_FILTER_PREFIX)
    ? filterStatus.slice(STAGE_FILTER_PREFIX.length)
    : undefined;
  const selectedStatus = filterStatus !== 'all' && !selectedStage ? filterStatus : undefined;

  // Явно выбранный статус или этап важнее режима: иначе «Завершено» в режиме
  // «В работе» давал бы пустой список.
  const categoryFilter = selectedStatus || selectedStage
    ? undefined
    : scope === 'active'
      ? 'active'
      : scope === 'completed'
        ? 'completed'
        : undefined;

  const filters = {
    search: searchQuery || undefined,
    status: selectedStatus,
    stage: selectedStage,
    partner_id: partnerIdParam,
    category: categoryFilter,
    verification: verificationParam || undefined,
    document_preparation_mode: filterPreparation !== 'all' ? filterPreparation : undefined,
    arbitration_manager_id: filterManager !== 'all' ? filterManager : undefined,
  };

  const summaryFilters = {
    search: searchQuery || undefined,
    status: selectedStatus,
    stage: selectedStage,
    partner_id: partnerIdParam,
    category: categoryFilter,
    document_preparation_mode: filterPreparation !== 'all' ? filterPreparation : undefined,
  };

  const applyScope = (value: ClientScope) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'active') next.delete('category');
    else next.set('category', value);
    setSearchParams(next, { replace: true });
  };

  const selectScope = (value: ClientScope) => {
    // Режим меняет выборку целиком, поэтому прежние статус и подготовку сбрасываем.
    setFilterStatus('all');
    setFilterPreparation('all');
    applyScope(value);
  };

  const selectStatus = (value: string) => {
    setFilterStatus(value);
    const stage = value.startsWith(STAGE_FILTER_PREFIX)
      ? (value.slice(STAGE_FILTER_PREFIX.length) as ClientStage)
      : STATUS_STAGE[value as keyof typeof STATUS_STAGE];
    if (!stage) return;
    // Не даём фильтру статуса конфликтовать с режимом списка.
    if (stage === 'completed' && scope === 'active') applyScope('completed');
    if (stage !== 'completed' && scope === 'completed') applyScope('active');
  };

  const selectPreparation = (value: PreparationFilter) => {
    setFilterPreparation(value);
    // Подготовка идёт только до суда, поэтому завершённые дела сбрасываем.
    if (value !== 'all' && scope === 'completed') applyScope('active');
  };
  const { data: verificationSummary } = useClientVerificationSummary(summaryFilters, {
    enabled: canVerify,
  });

  const setVerification = (value: '' | 'checked' | 'unchecked') => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set('verification', value);
    else next.delete('verification');
    setSearchParams(next, { replace: true });
  };

  const verificationLink = useMemo(() => {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    if (selectedStatus) params.set('status', selectedStatus);
    const search = params.toString();
    return `/admin/clients/verification${search ? `?${search}` : ''}`;
  }, [searchQuery, filterStatus]);

  const handleQuickCheck = (clientId: string) => {
    setVerificationMutation.mutate(
      { clientId, checked: true, comment: null },
      {
        onSuccess: () => {
          toast.success('Клиент отмечен проверенным', {
            action: {
              label: 'Отменить',
              onClick: () => {
                setVerificationMutation.mutate({ clientId, checked: false, comment: null });
              },
            },
          });
        },
        onError: (error) => toast.error(getApiErrorMessage(error)),
      },
    );
  };

  const { data: pages, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteAdminClients(filters);

  const loadMore = useCallback(() => { if (hasNextPage) fetchNextPage(); }, [hasNextPage, fetchNextPage]);
  const sentinelRef = useIntersectionObserver(loadMore, !!hasNextPage && !isFetchingNextPage);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const blob = await exportAdminClients({
        search: searchQuery || undefined,
        status: selectedStatus,
        stage: selectedStage,
        partner_id: partnerIdParam,
        category: categoryFilter,
        document_preparation_mode: filterPreparation !== 'all' ? filterPreparation : undefined,
        arbitration_manager_id: filterManager !== 'all' ? filterManager : undefined,
      });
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

  const clients = useMemo(() => pages?.pages.flatMap((p) => p.items) ?? [], [pages]);
  const total = pages?.pages[0]?.total ?? 0;

  const { data: arbitrationManagers } = useArbitrationManagers();
  const managerFilterOptions = [
    { value: 'all', label: 'Все управляющие' },
    { value: 'none', label: 'Не назначен' },
    ...(arbitrationManagers ?? []).map((manager) => ({ value: manager.id, label: manager.full_name })),
  ];

  const statusFilterGroups: SelectOptionGroup[] = [
    { label: 'Все', options: [{ value: 'all', label: 'Все статусы' }] },
    ...STAGE_ORDER.map((stage) => ({
      label: STAGE_LABELS[stage],
      selectable: {
        value: `${STAGE_FILTER_PREFIX}${stage}`,
        label: STAGE_LABELS[stage],
        hint: 'этап',
        tone: STAGE_TONE[stage],
      },
      options: STATUS_OPTIONS
        .filter((option) => STATUS_STAGE[option.value] === stage)
        .map((option) => ({ value: option.value, label: option.label })),
    })).filter((group) => group.options.length > 0),
  ];

  const fmtDate = (dateStr: string) => formatDateShort(dateStr, tz);

  const activeFiltersCount =
    [filterStatus, filterPreparation, filterManager].filter((f) => f !== 'all').length +
    (partnerIdParam ? 1 : 0) +
    (verificationParam ? 1 : 0);
  const partnerNameFromClients = partnerIdParam ? clients.find(c => c.partner_id === partnerIdParam)?.partner_name : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-gray-900">Клиенты</h1>
          <p className="text-gray-600 mt-2">
            {partnerIdParam
              ? <>Клиенты партнёра{partnerNameFromClients ? ` «${partnerNameFromClients}»` : ''}.{' '}
                  <button
                    className="text-blue-600 hover:underline"
                    onClick={() => setSearchParams({})}
                  >
                    Показать всех
                  </button>
                </>
              : <>Последние Должники, созданные за последний год.</>
            }
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canVerify && (
            <Link
              to={verificationLink}
              className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
            >
              <ShieldCheck className="w-4 h-4" />
              Проверять
            </Link>
          )}
          <button
            type="button"
            onClick={handleExport}
            disabled={isExporting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {isExporting ? 'Готовим файл…' : 'Выгрузить в Excel'}
          </button>
        </div>
      </div>

      {/* Поиск и фильтры */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200">
        <div className="p-4 flex gap-3">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input
              type="text"
              placeholder="Поиск по имени, номеру дела, партнеру..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
          </div>
          <button
            className={`flex items-center gap-2 px-4 py-2 border rounded-lg transition-colors text-sm ${
              showFilters 
                ? 'bg-blue-50 border-blue-300 text-blue-700' 
                : 'border-gray-300 hover:bg-gray-50 text-gray-700'
            }`}
            onClick={() => setShowFilters(!showFilters)}
          >
            <Filter className="w-4 h-4" />
            Фильтры
            {activeFiltersCount > 0 && (
              <span className="ml-1 bg-blue-600 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center">
                {activeFiltersCount}
              </span>
            )}
          </button>
        </div>
        
        {showFilters && (
          <div className="px-4 pb-4 border-t border-gray-200">
            <div className="pt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Статус</label>
                <CustomSelect
                  value={filterStatus}
                  onChange={selectStatus}
                  groups={statusFilterGroups}
                />
              </div>
              <div>
                <label htmlFor="preparation-filter" className="block text-xs font-medium text-gray-700 mb-1">
                  Кто готовит в суд
                </label>
                <CustomSelect
                  id="preparation-filter"
                  value={filterPreparation}
                  onChange={(value) => selectPreparation(value as PreparationFilter)}
                  options={PREPARATION_OPTIONS}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Арбитражный управляющий
                </label>
                <CustomSelect
                  value={filterManager}
                  onChange={setFilterManager}
                  options={managerFilterOptions}
                  searchable
                />
              </div>
            </div>
            
            {activeFiltersCount > 0 && (
              <div className="mt-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <Filter className="w-4 h-4" />
                  <span>Активных фильтров: {activeFiltersCount}</span>
                </div>
                <button
                  className="flex items-center gap-1 px-3 py-1.5 text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
                  onClick={() => {
                    // Один переход: иначе два setSearchParams перетрут друг друга.
                    const next = new URLSearchParams(searchParams);
                    next.delete('verification');
                    next.delete('category');
                    setSearchParams(next, { replace: true });
                    setFilterStatus('all');
                    setFilterPreparation('all');
                    setFilterManager('all');
                    setSearchQuery('');
                  }}
                >
                  <X className="w-4 h-4" />
                  Сбросить все
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {canVerify && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-1 text-sm shadow-sm">
            <button
              type="button"
              onClick={() => setVerification('')}
              className={`rounded-md px-3 py-1.5 ${!verificationParam ? 'bg-blue-600 font-medium text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              Все <span className={`ml-1 ${!verificationParam ? 'text-blue-200' : 'text-gray-400'}`}>{verificationSummary?.total ?? 0}</span>
            </button>
            <button
              type="button"
              onClick={() => setVerification('checked')}
              className={`rounded-md px-3 py-1.5 ${verificationParam === 'checked' ? 'bg-blue-600 font-medium text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              Проверенные <span className={`ml-1 ${verificationParam === 'checked' ? 'text-blue-200' : 'text-gray-400'}`}>{verificationSummary?.checked ?? 0}</span>
            </button>
            <button
              type="button"
              onClick={() => setVerification('unchecked')}
              className={`rounded-md px-3 py-1.5 ${verificationParam === 'unchecked' ? 'bg-blue-600 font-medium text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              Не проверенные <span className={`ml-1 ${verificationParam === 'unchecked' ? 'text-blue-200' : 'text-gray-400'}`}>{verificationSummary?.unchecked ?? 0}</span>
            </button>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600">
              Проверено <span className="font-semibold text-gray-900">{verificationSummary?.checked ?? 0}</span> из{' '}
              {verificationSummary?.total ?? 0}
            </span>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full rounded-full bg-emerald-500"
                style={{
                  width:
                    verificationSummary?.total && verificationSummary.checked
                      ? `${Math.max(1, Math.round((verificationSummary.checked / verificationSummary.total) * 100))}%`
                      : '0%',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Область списка и счётчик */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-1 text-sm shadow-sm">
          {SCOPE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => selectScope(option.value)}
              className={`rounded-md px-3 py-1.5 ${
                scope === option.value
                  ? 'bg-blue-600 font-medium text-white'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <span className="text-sm text-gray-600">
          Найдено записей: <span className="font-medium text-gray-900">{total}</span>
        </span>
      </div>

      {/* Таблица клиентов */}
      <div className="bg-white rounded-xl shadow-sm overflow-hidden border border-gray-200">
        {isLoading ? (
          <div className="px-4 py-12 text-center flex items-center justify-center gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span className="text-gray-500">Загрузка...</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full ${canVerify ? 'min-w-[1340px]' : 'min-w-[1280px]'}`}>
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">ФИО</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Партнёр</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Статус</th>
                  {canVerify && (
                    <th className="px-2 py-2.5 text-left text-xs font-medium text-emerald-700 uppercase">Проверен</th>
                  )}
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Регион</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Номер дела</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">АУ</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Стоимость</th>
                  <th className="px-2 py-2.5 text-left text-xs font-medium text-gray-600 uppercase">Дата создания</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {clients.length === 0 ? (
                  <tr>
                    <td colSpan={canVerify ? 9 : 8} className="px-4 py-12 text-center text-gray-500">
                      <div className="flex flex-col items-center gap-2">
                        <Search className="w-12 h-12 text-gray-300" />
                        <p className="text-sm">Ничего не найдено</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  clients.map((client) => (
                    <tr key={client.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="px-2 py-3">
                        <Link
                          to={`/admin/clients/${client.id}`}
                          className="text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline"
                        >
                          {client.full_name}
                        </Link>
                      </td>
                      <td className="px-2 py-3">
                        {client.partner_name ? (
                          <Link
                            to={`/admin/partners/${client.partner_id}`}
                            className="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline"
                          >
                            {client.partner_name}
                          </Link>
                        ) : (
                          <span className="text-sm text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-2 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusStageChip status={client.status} />
                          <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full border ${getStatusBadgeClass(client.status, true)}`}>
                            {getStatusLabel(client.status)}
                          </span>
                          {client.type === 'before_court' && (
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                client.document_preparation_mode === 'uritech'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-violet-50 text-violet-700'
                              }`}
                            >
                              {client.document_preparation_mode === 'uritech' ? 'Готовит ЮРИТЕХ' : 'Готовит партнёр'}
                            </span>
                          )}
                        </div>
                      </td>
                      {canVerify && (
                        <td className="px-2 py-3">
                          {client.verification ? (
                            <div className="flex items-center gap-1.5">
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white" title="Проверен">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              </span>
                              <span className="text-xs text-gray-500">
                                {formatDateShort(client.verification.checked_at, tz)}
                              </span>
                              {client.verification.comment && (
                                <span className="text-amber-500" title={client.verification.comment}>
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleQuickCheck(client.id)}
                              disabled={setVerificationMutation.isPending}
                              title="Отметить проверенным"
                              className="flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white transition-colors hover:border-emerald-500 disabled:opacity-50"
                            >
                              <span className="h-2 w-2 rounded-full bg-transparent" />
                            </button>
                          )}
                        </td>
                      )}
                      <td className="px-2 py-3">
                        <p className="text-sm text-gray-600">{client.region ?? '—'}</p>
                      </td>
                      <td className="px-2 py-3">
                        <p className="text-sm font-mono text-gray-700">
                          <CaseArbitrLink caseNumber={client.case_number} />
                        </p>
                      </td>
                      <td className="px-2 py-3">
                        {client.arbitration_manager_name ? (
                          <p
                            className="max-w-[180px] truncate text-sm text-gray-700"
                            title={client.arbitration_manager_name}
                          >
                            {client.arbitration_manager_name}
                          </p>
                        ) : (
                          <p className="text-sm text-gray-400">Не назначен</p>
                        )}
                      </td>
                      <td className="px-2 py-3">
                        <p className="text-sm font-semibold text-gray-900">
                          {client.court_fee_per_client != null
                            ? `${(client.court_fee_per_client / 100).toLocaleString('ru-RU')} ₽`
                            : '—'}
                        </p>
                      </td>
                      <td className="px-2 py-3">
                        <p className="text-sm text-gray-600">{fmtDate(client.created_at)}</p>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {(hasNextPage || isFetchingNextPage) && (
          <div ref={sentinelRef} className="flex justify-center py-4 border-t border-gray-200">
            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
          </div>
        )}
      </div>
    </div>
  );
}
