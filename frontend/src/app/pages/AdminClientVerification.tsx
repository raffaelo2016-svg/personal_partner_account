import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useMe } from '../hooks/useAuth';
import {
  useClientVerificationQueue,
  useSetClientVerification,
} from '../hooks/useClientVerifications';
import { fetchClientFiles } from '../api/upload';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  STATUS_OPTIONS,
  STATUS_STAGE,
  getStatusBadgeClass,
  getStatusLabel,
} from '../data/clientStatuses';
import CustomSelect, { type SelectOptionGroup } from '../components/ui/CustomSelect';
import { formatDateTime } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import { getApiErrorMessage } from '@/app/utils/apiError';

const DOC_CHECKLIST: { type: string; label: string }[] = [
  { type: 'passport', label: 'Паспорт' },
  { type: 'snils', label: 'СНИЛС' },
  { type: 'generated_application', label: 'Заявление' },
  { type: 'generated_inventory', label: 'Опись имущества' },
  { type: 'generated_creditors', label: 'Список кредиторов' },
  { type: 'credit_agreements', label: 'Кредитные договоры' },
];

const STATUS_OPTIONS_FOR_FILTER: SelectOptionGroup[] = [
  { label: 'Все', options: [{ value: '', label: 'Все статусы' }] },
  ...STAGE_ORDER.map((stage) => ({
    label: STAGE_LABELS[stage],
    options: STATUS_OPTIONS
      .filter((option) => STATUS_STAGE[option.value] === stage)
      .map((option) => ({ value: option.value, label: option.label })),
  })).filter((group) => group.options.length > 0),
];

const SORT_OPTIONS = [
  { value: 'oldest', label: 'Сначала старые' },
  { value: 'newest', label: 'Сначала новые' },
];

export default function AdminClientVerification() {
  const tz = useTimezone();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { data: me, isLoading: isMeLoading } = useMe();
  const canVerify = me?.role === 'super_admin' || !!me?.can_verify_clients;

  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [status, setStatus] = useState(searchParams.get('status') ?? '');
  const [sort, setSort] = useState<'oldest' | 'newest'>('oldest');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const panelRef = useRef<HTMLElement | null>(null);

  const filters = useMemo(
    () => ({
      search: search.trim() || undefined,
      status: status || undefined,
      sort,
      limit: 50,
    }),
    [search, status, sort],
  );

  const { data, isLoading, isError } = useClientVerificationQueue(filters, { enabled: canVerify });
  const items = data?.items ?? [];
  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  const verificationMutation = useSetClientVerification();

  useEffect(() => {
    if (items.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !items.some((item) => item.id === selectedId)) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId]);

  useEffect(() => {
    setComment(selected?.verification?.comment ?? '');
  }, [selected?.id]);

  const { data: files = [] } = useQuery({
    queryKey: ['adminClientFiles', selected?.id],
    queryFn: () => fetchClientFiles(selected!.id),
    enabled: !!selected?.id,
  });

  const uploadedTypes = useMemo(() => new Set(files.map((file) => file.document_type)), [files]);
  const uploadedChecklistCount = DOC_CHECKLIST.filter((doc) => uploadedTypes.has(doc.type)).length;

  const selectNext = useCallback(() => {
    if (items.length === 0) return;
    const index = items.findIndex((item) => item.id === selected?.id);
    const next = items[(index + 1) % items.length];
    if (next) setSelectedId(next.id);
  }, [items, selected?.id]);

  const markChecked = useCallback(() => {
    if (!selected || verificationMutation.isPending) return;
    const clientId = selected.id;
    const fullName = selected.full_name;
    verificationMutation.mutate(
      { clientId, checked: true, comment: comment.trim() || null },
      {
        onSuccess: () => {
          queryClient.setQueryData(
            ['adminClientVerificationQueue', filters],
            (old: typeof data) =>
              old
                ? {
                    ...old,
                    items: old.items.filter((item) => item.id !== clientId),
                    checked: old.checked + 1,
                    unchecked: Math.max(old.unchecked - 1, 0),
                  }
                : old,
          );
          setComment('');
          toast.success(`Клиент «${fullName}» проверен`, {
            action: {
              label: 'Отменить',
              onClick: () => {
                verificationMutation.mutate({ clientId, checked: false, comment: null });
              },
            },
          });
        },
        onError: (error) => toast.error(getApiErrorMessage(error)),
      },
    );
  }, [comment, data, filters, queryClient, selected, verificationMutation]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const inField =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'A' ||
        !!target?.isContentEditable;

      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && tag === 'TEXTAREA') {
        event.preventDefault();
        markChecked();
        return;
      }
      if (inField) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        markChecked();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        selectNext();
      } else if (event.key.toLowerCase() === 's' || event.key.toLowerCase() === 'ы') {
        event.preventDefault();
        selectNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [markChecked, selectNext]);

  if (isMeLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!canVerify) {
    return <Navigate to="/admin/clients" replace />;
  }

  const total = data?.total ?? 0;
  const checked = data?.checked ?? 0;
  const unchecked = data?.unchecked ?? 0;
  const progress = total > 0 && checked > 0 ? Math.max(1, Math.round((checked / total) * 100)) : 0;

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100vh-9rem)]">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-xs text-gray-400">
            <Link to="/admin/clients" className="hover:text-blue-600">
              Все клиенты
            </Link>
            <span>/</span>
            <span className="text-gray-500">Проверка</span>
          </div>
          <h1 className="text-2xl font-semibold text-gray-950">Проверка клиентов</h1>
          <p className="mt-1 text-sm text-gray-500">
            Отмечайте карточки по одной. Комментарий — если что-то не совпало.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-xs text-gray-500">Проверено</p>
            <p className="text-lg font-semibold text-gray-950">
              {checked} <span className="text-sm font-normal text-gray-500">из {total}</span>
            </p>
          </div>
          <div className="h-2 w-40 overflow-hidden rounded-full bg-gray-200">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${progress}%` }} />
          </div>
          <Link
            to="/admin/clients"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            Выйти
          </Link>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[280px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Клиент: ФИО или номер дела"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="w-56">
          <CustomSelect
            value={status}
            onChange={setStatus}
            groups={STATUS_OPTIONS_FOR_FILTER}
            size="sm"
          />
        </div>
        <div className="w-48">
          <CustomSelect
            value={sort}
            onChange={(value) => setSort(value as 'oldest' | 'newest')}
            options={SORT_OPTIONS}
            size="sm"
          />
        </div>
        <span className="ml-auto text-xs text-gray-500">В очереди {unchecked}</span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(360px,0.95fr)]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-900">
              <FileText className="h-4 w-4 text-gray-400" />
              Очередь <span className="text-gray-400">{unchecked}</span>
            </div>
            <span className="text-xs text-gray-500">Непроверенные · сначала старые</span>
          </div>

          {isLoading ? (
            <div className="flex flex-1 items-center justify-center py-16 text-gray-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Загружаем очередь…
            </div>
          ) : isError ? (
            <div className="p-6 text-sm text-red-700">Не удалось загрузить очередь. Обновите страницу.</div>
          ) : items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center text-gray-500">
              <CheckCircle2 className="h-10 w-10 text-emerald-500" />
              <p className="text-sm font-medium text-gray-900">Очередь пуста</p>
              <p className="text-xs">Все клиенты по текущему фильтру проверены.</p>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {items.map((client) => {
                const active = client.id === selected?.id;
                return (
                  <button
                    key={client.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(client.id);
                      panelRef.current?.focus();
                    }}
                    className={`flex w-full items-center gap-3 border-l-2 px-4 py-3 text-left transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-transparent hover:bg-gray-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-medium ${active ? 'text-blue-950' : 'text-gray-900'}`}>
                        {client.full_name}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-gray-500">
                        {client.case_number || 'номер не указан'} · {client.partner_name || 'Без партнёра'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusBadgeClass(client.status, true)}`}
                      >
                        {getStatusLabel(client.status)}
                      </span>
                      <span className="text-xs text-gray-400">{client.region || 'регион не указан'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <aside
          ref={panelRef}
          tabIndex={-1}
          className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm focus:outline-none"
        >
          {selected ? (
            <>
              <div className="border-b border-gray-100 px-5 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-gray-400">Клиент</p>
                    <h2 className="mt-1 break-words text-xl font-semibold leading-tight text-gray-950">
                      {selected.full_name}
                    </h2>
                    <p className="mt-1 truncate text-xs text-gray-500">ID: {selected.id}</p>
                  </div>
                  <Link
                    to={`/admin/clients/${selected.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                  >
                    Открыть карточку <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <div className="col-span-2">
                    <p className="mb-1 text-xs text-gray-500">Статус</p>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusBadgeClass(selected.status, true)}`}
                    >
                      {getStatusLabel(selected.status)}
                    </span>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-gray-500">Номер дела</p>
                    <p className="font-mono text-sm text-gray-900">{selected.case_number || '—'}</p>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-gray-500">Регион</p>
                    <p className="text-gray-900">{selected.region || '—'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="mb-1 text-xs text-gray-500">Арбитражный суд</p>
                    <p className="text-gray-900">{selected.arbitrage_court || '—'}</p>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-gray-500">Партнёр</p>
                    <p className="text-gray-900">{selected.partner_name || 'Без партнёра'}</p>
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-gray-500">Тип</p>
                    <p className="text-gray-900">{selected.type === 'before_court' ? 'До суда' : 'В суде'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="mb-1 text-xs text-gray-500">Карточка обновлена</p>
                    <p className="text-gray-900">{formatDateTime(selected.updated_at, tz)}</p>
                  </div>
                </div>

                <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-gray-900">Документы</p>
                    <span className="text-xs text-gray-500">
                      {uploadedChecklistCount} из {DOC_CHECKLIST.length}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    {DOC_CHECKLIST.map((doc) => {
                      const uploaded = uploadedTypes.has(doc.type);
                      return (
                        <span
                          key={doc.type}
                          className={`flex items-center gap-1.5 ${uploaded ? 'text-gray-700' : 'text-gray-400'}`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                              uploaded ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-400'
                            }`}
                          >
                            {uploaded ? <Check className="h-2.5 w-2.5" /> : <X className="h-2.5 w-2.5" />}
                          </span>
                          {doc.label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="flex items-center justify-between text-sm font-medium text-gray-900">
                    Комментарий к проверке
                    <span className="text-xs font-normal text-gray-400">необязательно</span>
                  </label>
                  <textarea
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    rows={2}
                    maxLength={1000}
                    placeholder="Что не совпало? Если всё в порядке — можно оставить пустым."
                    className="mt-2 w-full resize-none rounded-lg border border-gray-300 p-3 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="border-t border-gray-100 px-5 py-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={markChecked}
                    disabled={verificationMutation.isPending}
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {verificationMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    Проверен
                  </button>
                  <button
                    type="button"
                    onClick={selectNext}
                    disabled={items.length < 2}
                    className="flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Пропустить <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-gray-400">
                  <ArrowDown className="h-3 w-3" /> Enter — проверить · ↓ — следующий · S — пропустить
                </p>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center text-gray-500">
              <ShieldCheck className="h-10 w-10 text-emerald-500" />
              <p className="text-sm font-medium text-gray-900">Проверять нечего</p>
              <p className="text-xs">По текущему фильтру все клиенты уже проверены.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
