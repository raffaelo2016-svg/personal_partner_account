import { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Search, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import Avatar from '@/app/components/Avatar';
import {
  assignPartnersToAdmin,
  fetchAdminPartners,
  listAdmins,
  removePartnerFromAdmin,
} from '@/app/api/adminAccess';
import { fetchAllPartners } from '@/app/api/partners';
import { useAuthStore } from '@/app/store/authStore';
import { getApiErrorMessage } from '@/app/utils/apiError';
import { pluralRu } from '@/app/utils/plural';
import type { Partner } from '@/app/types';

const PARTNER_STATUS: Record<string, { label: string; className: string }> = {
  active: { label: 'Активный', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  pending: { label: 'На проверке', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  blocked: { label: 'Заблокирован', className: 'bg-red-50 text-red-700 border-red-200' },
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Администратор',
  super_admin: 'Супер-админ',
  agent: 'Агент',
};

const PRIMARY_BUTTON_CLASS =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50';

function clientsLabel(count: number): string {
  return `${count} ${pluralRu(count, 'клиент', 'клиента', 'клиентов')}`;
}

function matchesSearch(partner: Partner, query: string): boolean {
  if (!query) return true;
  const haystack = [
    partner.company_name,
    partner.short_name,
    partner.region,
    partner.inn,
    partner.email,
    partner.director_name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

function shortName(fullName: string | null | undefined): string {
  const value = (fullName ?? '').trim();
  if (!value) return 'занят';
  const first = value.split(/\s+/)[0];
  return first.includes('@') ? first.split('@')[0] : first;
}

export default function AdminAdminCard() {
  const { id } = useParams();
  const currentUser = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const cardQuery = useQuery({
    queryKey: ['admin', 'admins', id, 'partners'],
    queryFn: () => fetchAdminPartners(id as string),
    enabled: !!id && currentUser?.role === 'super_admin',
  });

  const adminsQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => listAdmins(),
    enabled: currentUser?.role === 'super_admin',
    staleTime: 60_000,
  });

  const allPartnersQuery = useQuery({
    queryKey: ['admin', 'partners', 'all'],
    queryFn: fetchAllPartners,
    enabled: pickerOpen && currentUser?.role === 'super_admin',
    staleTime: 60_000,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'admins', id, 'partners'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'partners'] });
  };

  const assignMutation = useMutation({
    mutationFn: (partnerIds: string[]) => assignPartnersToAdmin(id as string, partnerIds),
    onSuccess: (response) => {
      queryClient.setQueryData(['admin', 'admins', id, 'partners'], response);
      invalidate();
      setSelected(new Set());
      setSearch('');
      setPickerOpen(false);
      toast.success('Партнёры закреплены');
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const removeMutation = useMutation({
    mutationFn: (partnerId: string) => removePartnerFromAdmin(id as string, partnerId),
    onSuccess: () => {
      invalidate();
      toast.success('Партнёр откреплён');
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const assignedIds = useMemo(
    () => new Set((cardQuery.data?.partners ?? []).map((partner) => partner.id)),
    [cardQuery.data],
  );

  const availablePartners = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (allPartnersQuery.data ?? []).filter(
      (partner) => !assignedIds.has(partner.id) && matchesSearch(partner, query),
    );
  }, [allPartnersQuery.data, assignedIds, search]);

  const allVisibleSelected =
    availablePartners.length > 0 && availablePartners.every((partner) => selected.has(partner.id));

  const togglePartner = (partnerId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(partnerId)) next.delete(partnerId);
      else next.add(partnerId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        availablePartners.forEach((partner) => next.delete(partner.id));
      } else {
        availablePartners.forEach((partner) => next.add(partner.id));
      }
      return next;
    });
  };

  if (currentUser && currentUser.role !== 'super_admin') {
    return <Navigate to="/admin" replace />;
  }

  if (cardQuery.isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (cardQuery.isError || !cardQuery.data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <p className="text-lg font-medium text-gray-900">Не удалось открыть карточку администратора</p>
        <Link to="/admin/admins" className="text-sm font-medium text-blue-600 hover:underline">
          Вернуться к списку админов
        </Link>
      </div>
    );
  }

  const { admin, partners } = cardQuery.data;
  const adminMeta = (adminsQuery.data ?? []).find((item) => item.id === admin.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <Link
            to="/admin/admins"
            aria-label="Назад к списку админов"
            className="mt-1 rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <Avatar
            src={admin.avatar_url}
            name={admin.full_name}
            fallbackText={admin.email}
            size="lg"
          />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold text-gray-900">
              {admin.full_name?.trim() || 'Без имени'}
            </h1>
            <p className="truncate text-sm text-gray-600">
              {admin.position?.trim() || 'Администратор'}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
              <span className="truncate">{admin.email}</span>
              {adminMeta?.login && <span className="font-mono">{adminMeta.login}</span>}
              {adminMeta && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 ${
                    adminMeta.role === 'super_admin'
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                      : 'border-gray-200 bg-gray-50 text-gray-600'
                  }`}
                >
                  {ROLE_LABELS[adminMeta.role] ?? adminMeta.role}
                </span>
              )}
              {adminMeta && !adminMeta.is_active && (
                <span className="font-medium text-red-600">Заблокирован</span>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-5 py-4 text-center shadow-sm">
          <div className="text-2xl font-semibold text-gray-900">{partners.length}</div>
          <div className="text-xs text-gray-500">закреплено партнёров</div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Партнёры</h2>
            <p className="text-sm text-gray-500">
              Один партнёр — один администратор. Количество партнёров не ограничено.
            </p>
          </div>
          <button
            type="button"
            className={PRIMARY_BUTTON_CLASS}
            onClick={() => {
              setPickerOpen((value) => !value);
              setSearch('');
            }}
          >
            <UserPlus className="h-4 w-4" />
            {pickerOpen ? 'Скрыть выбор' : 'Добавить партнёров'}
          </button>
        </div>

        {pickerOpen && (
          <div className="border-b border-gray-200 bg-gray-50/70">
            <div className="flex flex-col gap-2 border-b border-gray-200 p-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Найти по названию, региону, ИНН или почте"
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
              <label
                className={`inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 ${
                  availablePartners.length === 0 || allPartnersQuery.isLoading
                    ? 'opacity-50'
                    : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  disabled={availablePartners.length === 0 || allPartnersQuery.isLoading}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600"
                />
                Выбрать всех
              </label>
            </div>

            <div className="max-h-72 overflow-y-auto bg-white">
              {allPartnersQuery.isLoading && (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
                </div>
              )}
              {!allPartnersQuery.isLoading && allPartnersQuery.isError && (
                <p className="px-4 py-8 text-center text-sm text-red-600">
                  Не удалось загрузить список партнёров. Закройте и откройте выбор снова.
                </p>
              )}
              {!allPartnersQuery.isLoading &&
                !allPartnersQuery.isError &&
                availablePartners.length === 0 && (
                  <p className="px-4 py-8 text-center text-sm text-gray-500">
                    {search.trim()
                      ? 'Никого не нашли — попробуйте другой запрос.'
                      : 'Все партнёры уже закреплены за этим администратором.'}
                  </p>
                )}
              {availablePartners.map((partner) => {
                const status = PARTNER_STATUS[partner.status] ?? {
                  label: partner.status,
                  className: 'bg-gray-50 text-gray-600 border-gray-200',
                };
                const isSelected = selected.has(partner.id);
                const busyManager =
                  partner.manager_id && partner.manager_id !== id ? partner.manager_name : null;
                return (
                  <label
                    key={partner.id}
                    className={`flex cursor-pointer items-start gap-3 border-b border-gray-100 px-4 py-3 last:border-0 ${
                      isSelected ? 'bg-blue-50/60' : 'hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => togglePartner(partner.id)}
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-gray-900">
                          {partner.company_name}
                        </span>
                        {busyManager && (
                          <span
                            title={`Закреплён за ${partner.manager_name ?? 'другим администратором'}`}
                            className="inline-flex max-w-[12rem] items-center truncate rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"
                          >
                            {shortName(partner.manager_name)}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                        {partner.region && <span>{partner.region}</span>}
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 ${status.className}`}>
                          {status.label}
                        </span>
                        <span>{clientsLabel(partner.clients_count ?? 0)}</span>
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 p-3">
              <p className="text-sm text-gray-600">
                Выбрано: <span className="font-medium text-gray-900">{selected.size}</span>
                <span className="ml-2 text-xs text-gray-400">без ограничений</span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="inline-flex items-center justify-center rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  onClick={() => {
                    setSelected(new Set());
                    setSearch('');
                    setPickerOpen(false);
                  }}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className={PRIMARY_BUTTON_CLASS}
                  disabled={selected.size === 0 || assignMutation.isPending}
                  onClick={() => assignMutation.mutate(Array.from(selected))}
                >
                  {assignMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Закрепить{selected.size > 0 ? ` (${selected.size})` : ''}
                </button>
              </div>
            </div>
          </div>
        )}

        {partners.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm text-gray-600">За администратором пока не закреплён ни один партнёр.</p>
            <p className="mt-1 text-xs text-gray-400">
              Нажмите «Добавить партнёров», чтобы выбрать из списка.
            </p>
          </div>
        ) : (
          <ul>
            {partners.map((partner) => {
              const status = PARTNER_STATUS[partner.status] ?? {
                label: partner.status,
                className: 'bg-gray-50 text-gray-600 border-gray-200',
              };
              return (
                <li
                  key={partner.id}
                  className="flex items-center gap-3 border-b border-gray-100 px-4 py-3 last:border-0"
                >
                  <Avatar name={partner.company_name} fallbackText={partner.company_name} size="md" />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/admin/partners/${partner.id}`}
                      className="block truncate text-sm font-medium text-gray-900 hover:text-blue-600"
                    >
                      {partner.company_name}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                      {partner.region && <span>{partner.region}</span>}
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 ${status.className}`}>
                        {status.label}
                      </span>
                      <span>{clientsLabel(partner.clients_count ?? 0)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeMutation.mutate(partner.id)}
                    disabled={removeMutation.isPending && removeMutation.variables === partner.id}
                    title="Открепить партнёра"
                    aria-label={`Открепить ${partner.company_name}`}
                    className="rounded-md p-2 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    {removeMutation.isPending && removeMutation.variables === partner.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <X className="h-4 w-4" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="text-xs text-gray-400">
        Если партнёр уже закреплён за другим администратором, при выборе он перейдёт к текущему — с записью
        в журнале.
      </p>
    </div>
  );
}
