import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Clock3,
  Gauge,
  Loader2,
  Scale,
  Users,
} from 'lucide-react';
import { fetchCasesAnalytics } from '../api/adminAnalytics';
import {
  STATUS_BADGE_BORDERED,
  STATUS_DOT_CLASSES,
  STATUS_LABELS,
  type ClientStatus,
} from '../data/clientStatuses';

const NUMBER_FORMATTER = new Intl.NumberFormat('ru-RU');

function formatNumber(value: number): string {
  return NUMBER_FORMATTER.format(value);
}

const GROUP_LABELS: Record<string, string> = {
  before_court: 'До суда',
  in_court: 'В процедуре',
  completed: 'Завершено',
};

export default function AdminCases() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'analytics', 'cases'],
    queryFn: fetchCasesAnalytics,
    refetchInterval: 60_000,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500">
        <Loader2 className="w-6 h-6 animate-spin mr-2" />
        Считаем портфель…
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="bg-white rounded-xl border border-red-200 p-6 text-red-700">
        Не удалось загрузить аналитику по делам. Обновите страницу.
      </div>
    );
  }

  const total = data.total || 1;
  const maxStatus = Math.max(...data.by_status.map((s) => s.count), 1);
  const topPartners = data.by_partner.slice(0, 10);

  const cards = [
    {
      label: 'Всего в работе',
      value: data.total,
      note: 'клиентов в базе',
      icon: Users,
      tone: 'bg-blue-100 text-blue-700',
    },
    {
      label: 'До суда',
      value: data.by_group.before_court,
      note: 'документы и подача',
      icon: Briefcase,
      tone: 'bg-sky-100 text-sky-700',
    },
    {
      label: 'В процедуре',
      value: data.by_group.in_court,
      note: 'заседания и торги',
      icon: Scale,
      tone: 'bg-violet-100 text-violet-700',
    },
    {
      label: 'В реализации',
      value: data.in_realization,
      note: 'самый долгий этап',
      icon: Gauge,
      tone: 'bg-emerald-100 text-emerald-700',
    },
    {
      label: `Без движения ${data.no_movement_days}+ дней`,
      value: data.without_movement,
      note: 'нужна сверка',
      icon: AlertTriangle,
      tone: 'bg-red-100 text-red-700',
      alert: true,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-gray-400 mb-1">Обзор / Дела</div>
          <h1 className="text-3xl font-semibold text-gray-900">Дела</h1>
          <p className="text-gray-600 mt-2">
            Портфель по статусам. Нажмите на статус, чтобы открыть список его дел.
          </p>
        </div>
        <Link
          to="/admin/cases/list"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          Открыть список дел
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        {cards.map((card) => (
          <div
            key={card.label}
            className={`bg-white rounded-xl border p-4 ${
              card.alert ? 'border-red-200' : 'border-gray-200'
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm text-gray-600">{card.label}</span>
              <span className={`p-2 rounded-lg ${card.tone}`}>
                <card.icon className="w-4 h-4" />
              </span>
            </div>
            <div className={`text-2xl font-semibold ${card.alert ? 'text-red-600' : 'text-gray-900'}`}>
              {formatNumber(card.value)}
            </div>
            <div className="text-xs text-gray-500 mt-1">{card.note}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-white rounded-xl border border-gray-200 shadow-sm">
          <div className="px-5 py-4 border-b border-gray-100">
            <h2 className="font-semibold text-gray-900">Статусы портфеля</h2>
            <p className="text-sm text-gray-500 mt-1">Сколько дел в каждом статусе и их доля</p>
          </div>
          <div className="divide-y divide-gray-100">
            {data.by_status.map((row) => {
              const status = row.status as ClientStatus;
              const label = STATUS_LABELS[status] ?? row.status;
              const badge = STATUS_BADGE_BORDERED[status] ?? 'bg-gray-100 text-gray-700 border-gray-200';
              const dot = STATUS_DOT_CLASSES[status] ?? 'bg-gray-400';
              const share = Math.round((row.count / total) * 100);
              return (
                <Link
                  key={row.status}
                  to={`/admin/cases/list?status=${encodeURIComponent(row.status)}`}
                  className="flex items-center gap-4 px-5 py-3 hover:bg-gray-50"
                >
                  <span className={`w-2 h-2 rounded-full flex-none ${dot}`} />
                  <span
                    className={`text-xs px-2 py-1 rounded-md border flex-none min-w-[190px] ${badge}`}
                  >
                    {label}
                  </span>
                  <span className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                    <span
                      className="block h-full bg-blue-500 rounded-full"
                      style={{ width: `${Math.max(2, Math.round((row.count / maxStatus) * 100))}%` }}
                    />
                  </span>
                  <span className="w-16 text-right font-semibold text-gray-900 tabular-nums">
                    {formatNumber(row.count)}
                  </span>
                  <span className="w-12 text-right text-sm text-gray-500 tabular-nums">{share}%</span>
                  <ArrowRight className="w-4 h-4 text-gray-300" />
                </Link>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
            <h2 className="font-semibold text-gray-900">Состав портфеля</h2>
            <div className="flex h-7 rounded-lg overflow-hidden mt-4">
              <div
                className="bg-sky-400"
                style={{ width: `${(data.by_group.before_court / total) * 100}%` }}
                title="До суда"
              />
              <div
                className="bg-violet-500"
                style={{ width: `${(data.by_group.in_court / total) * 100}%` }}
                title="В процедуре"
              />
              <div
                className="bg-emerald-500"
                style={{ width: `${(data.by_group.completed / total) * 100}%` }}
                title="Завершено"
              />
            </div>
            <div className="mt-4 space-y-2 text-sm">
              {(['before_court', 'in_court', 'completed'] as const).map((key, index) => (
                <div key={key} className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-sm ${
                      ['bg-sky-400', 'bg-violet-500', 'bg-emerald-500'][index]
                    }`}
                  />
                  <span className="text-gray-600">{GROUP_LABELS[key]}</span>
                  <span className="ml-auto font-medium text-gray-900 tabular-nums">
                    {formatNumber(data.by_group[key])}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
            <h2 className="font-semibold text-gray-900">Кто ведёт дела</h2>
            <p className="text-sm text-gray-500 mt-1">Топ-10 партнёров по числу клиентов</p>
            <div className="mt-3 space-y-2">
              {topPartners.map((partner, index) => (
                <div key={partner.partner_id} className="flex items-center gap-2 text-sm">
                  <span className="w-5 text-gray-400 tabular-nums">{index + 1}</span>
                  <span className="text-gray-700 truncate">{partner.company_name}</span>
                  <span className="ml-auto font-medium text-gray-900 tabular-nums">
                    {formatNumber(partner.count)}
                  </span>
                </div>
              ))}
              {!topPartners.length && (
                <div className="text-sm text-gray-500">Данных пока нет.</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 text-xs text-gray-400">
        <Clock3 className="w-3.5 h-3.5" />
        Обновлено: {new Date(data.generated_at).toLocaleString('ru-RU')}
        {' · '}
        новых клиентов за 30 дней: {formatNumber(data.new_last_30_days)}
      </div>
    </div>
  );
}
