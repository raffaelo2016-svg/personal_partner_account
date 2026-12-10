import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Settings as SettingsIcon, Bell, Lock, Loader2, Check, X, User, Smile, ListChecks, Scale } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchSystemSettings,
  updateSystemSettings,
  fetchNotificationPreferences,
  updateNotificationPreferences,
  changeAdminPassword,
} from '../api/adminSettings';
import type { SystemSettingData } from '../api/adminSettings';
import { useMe, useUpdateProfile } from '../hooks/useAuth';
import { useAdminClientStatuses } from '../hooks/useAdminClientStatuses';
import {
  getStatusBadgeClass,
  getStatusLabel,
  resolveStatusCatalog,
  type StatusFlag,
} from '../data/clientStatuses';

const STATUS_FLAG_LABELS: Record<Exclude<StatusFlag, null>, string> = {
  action: 'действие',
  stop: 'стоп',
  final: 'финал',
};

const STATUS_FLAG_CLASSES: Record<Exclude<StatusFlag, null>, string> = {
  action: 'border-amber-200 bg-amber-50 text-amber-700',
  stop: 'border-red-200 bg-red-50 text-red-700',
  final: 'border-gray-200 bg-gray-100 text-gray-600',
};

const SETTING_LABELS: Record<string, { label: string; description: string }> = {
  system_name: { label: 'Название системы', description: '' },
  language: { label: 'Язык интерфейса', description: '' },
  timezone: { label: 'Часовой пояс', description: '' },
};

export default function AdminSettings() {
  const queryClient = useQueryClient();
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  const { data: settings = [], isLoading: settingsLoading } = useQuery({
    queryKey: ['adminSettings'],
    queryFn: fetchSystemSettings,
  });

  const { data: notifPrefs } = useQuery({
    queryKey: ['adminNotifPrefs'],
    queryFn: fetchNotificationPreferences,
  });

  const { data: me } = useMe();
  const updateProfile = useUpdateProfile();
  const [fullName, setFullName] = useState('');

  const { data: remoteStatusCatalog } = useAdminClientStatuses();
  const statusCatalog = useMemo(
    () => resolveStatusCatalog(remoteStatusCatalog),
    [remoteStatusCatalog],
  );
  const statusStageColumns = useMemo(
    () => statusCatalog.stages.map((stage) => ({
      ...stage,
      statuses: statusCatalog.statuses.filter((status) => status.stage === stage.value),
    })),
    [statusCatalog],
  );

  useEffect(() => {
    setFullName(me?.full_name ?? '');
  }, [me?.full_name]);

  function saveProfile() {
    updateProfile.mutate(fullName.trim(), {
      onSuccess: () => toast.success('ФИО сохранено'),
      onError: () => toast.error('Не удалось сохранить ФИО'),
    });
  }


  const updateSettingsMutation = useMutation({
    mutationFn: (updates: Record<string, string>) => updateSystemSettings(updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminSettings'] });
      setEditingKey(null);
      toast.success('Настройка обновлена');
    },
    onError: () => toast.error('Ошибка при обновлении настройки'),
  });

  const updateNotifMutation = useMutation({
    mutationFn: (prefs: Record<string, boolean>) => updateNotificationPreferences(prefs),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminNotifPrefs'] });
      toast.success('Настройки уведомлений обновлены');
    },
  });

  const changePwdMutation = useMutation({
    mutationFn: () => changeAdminPassword(currentPwd, newPwd),
    onSuccess: () => {
      setShowPasswordForm(false);
      setCurrentPwd('');
      setNewPwd('');
      toast.success('Пароль успешно изменён');
    },
    onError: () => toast.error('Ошибка при смене пароля'),
  });


  function startEdit(setting: SystemSettingData) {
    setEditingKey(setting.key);
    setEditValue(setting.value);
  }

  function saveEdit() {
    if (editingKey) {
      updateSettingsMutation.mutate({ [editingKey]: editValue });
    }
  }

  function handleNotifToggle(field: string, value: boolean) {
    updateNotifMutation.mutate({ [field]: value });
  }

  const settingsMap = Object.fromEntries(settings.map((s) => [s.key, s]));

  if (settingsLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-gray-900">Настройки системы</h1>
        <p className="text-gray-600 mt-2">Управление конфигурацией и параметрами системы</p>
      </div>

      {/* Мой профиль */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
            <User className="w-5 h-5 text-indigo-600" />
          </div>
          <h2 className="text-xl font-semibold text-gray-900">Мой профиль</h2>
        </div>
        <div className="space-y-4">
          <div className="py-3 border-b border-gray-200">
            <p className="font-medium text-gray-900">Почта</p>
            <p className="text-sm text-gray-600">{me?.email ?? '—'}</p>
          </div>
          <div className="py-3">
            <p className="font-medium text-gray-900">ФИО</p>
            <p className="text-sm text-gray-600 mb-2">
              Так вас подписывают в обсуждении задач — вместо адреса почты
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Имя и фамилия"
                maxLength={255}
                className="w-full max-w-sm border rounded-lg px-3 py-2 text-sm"
              />
              <button
                onClick={saveProfile}
                disabled={updateProfile.isPending || fullName.trim() === (me?.full_name ?? '')}
                className="px-4 py-2 bg-slate-700 text-white rounded-lg hover:bg-slate-800 text-sm disabled:opacity-50"
              >
                {updateProfile.isPending ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Оформление */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
            <Smile className="w-5 h-5 text-emerald-600" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-gray-900">Эмодзи</h2>
            <p className="text-sm text-gray-600">Фирменный набор ЮРИТЕХ для чата с партнёрами</p>
          </div>
        </div>
        <Link
          to="/admin/emoji"
          className="inline-flex items-center gap-2 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
        >
          Настроить эмодзи
        </Link>
      </div>

      {/* General Settings */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-slate-100 rounded-lg flex items-center justify-center">
            <SettingsIcon className="w-5 h-5 text-slate-600" />
          </div>
          <h2 className="text-xl font-semibold text-gray-900">Общие настройки</h2>
        </div>
        <div className="space-y-4">
          {['system_name', 'language'].map((key) => {
            const setting = settingsMap[key];
            const meta = SETTING_LABELS[key] || { label: key, description: '' };
            const isEditing = editingKey === key;
            return (
              <div key={key} className="flex items-center justify-between py-3 border-b border-gray-200">
                <div>
                  <p className="font-medium text-gray-900">{meta.label}</p>
                  {isEditing ? (
                    <div className="flex items-center gap-2 mt-1">
                      <input
                        type="text"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        className="border rounded-lg px-3 py-1 text-sm"
                        autoFocus
                      />
                      <button onClick={saveEdit} className="text-green-600 hover:text-green-700">
                        <Check className="w-4 h-4" />
                      </button>
                      <button onClick={() => setEditingKey(null)} className="text-gray-400 hover:text-gray-600">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">{setting?.value || '—'}</p>
                  )}
                </div>
                {!isEditing && (
                  <button
                    className="text-sm text-blue-600 hover:underline"
                    onClick={() => setting && startEdit(setting)}
                  >
                    Изменить
                  </button>
                )}
              </div>
            );
          })}
          <div className="py-3">
            <p className="font-medium text-gray-900 mb-2">Часовой пояс</p>
            <p className="text-sm font-medium text-gray-900">Москва (МСК, UTC+3)</p>
            <p className="mt-1 text-xs text-gray-500">Единый часовой пояс для всех пользователей кабинета</p>
          </div>
        </div>
      </div>


      {/* Статусы дел */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 bg-teal-100 rounded-lg flex items-center justify-center">
            <ListChecks className="w-5 h-5 text-teal-600" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-gray-900">Статусы дел</h2>
            <p className="text-sm text-gray-600">25 статусов, 5 этапов — справочник</p>
          </div>
        </div>
        <p className="mb-6 text-sm text-gray-600">
          Этапы идут по порядку дела. Пометки: «действие» — нужны документы или решение,
          «стоп» — дело остановлено, но обратимо, «финал» — дело закрыто.
        </p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          {statusStageColumns.map((stage) => (
            <div key={stage.value} className="rounded-xl border border-gray-200 bg-gray-50/40 p-4">
              <div className="mb-3 flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 flex-none rounded-full"
                  style={{ backgroundColor: stage.color }}
                />
                <h3 className="text-sm font-semibold text-gray-900">{stage.label}</h3>
                <span className="ml-auto text-xs text-gray-400">{stage.statuses.length}</span>
              </div>
              <div className="space-y-3">
                {stage.statuses.map((status) => {
                  return (
                    <div key={status.value} className="border-t border-gray-200/70 pt-3 first:border-t-0 first:pt-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${getStatusBadgeClass(status.value)}`}>
                          {status.label}
                        </span>
                        {status.flag && (
                          <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium ${STATUS_FLAG_CLASSES[status.flag]}`}>
                            {STATUS_FLAG_LABELS[status.flag]}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
                        {status.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Арбитражные управляющие */}
      {me?.role === 'super_admin' && (
        <div className="bg-white rounded-xl shadow-sm p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
              <Scale className="w-5 h-5 text-indigo-600" />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-gray-900">Арбитражные управляющие</h2>
              <p className="text-sm text-gray-600">
                Справочник АУ: администратор выбирает управляющего в карточке клиента
              </p>
            </div>
          </div>
          <Link
            to="/admin/arbitration-managers"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
          >
            Открыть справочник
          </Link>
        </div>
      )}

      {/* Notifications */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
            <Bell className="w-5 h-5 text-blue-600" />
          </div>
          <h2 className="text-xl font-semibold text-gray-900">Уведомления</h2>
        </div>
        <div className="space-y-4">
          {[
            { key: 'email_notifications', label: 'Email уведомления', desc: 'Получать уведомления на email' },
            { key: 'new_partner_notifications', label: 'Уведомления о новых партнерах', desc: 'Оповещение при регистрации новых партнеров' },
            { key: 'critical_events', label: 'Критические события', desc: 'Уведомления о критических событиях системы' },
          ].map((item, idx) => (
            <label key={item.key} className={`flex items-center justify-between py-3 cursor-pointer ${idx < 2 ? 'border-b border-gray-200' : ''}`}>
              <div>
                <p className="font-medium text-gray-900">{item.label}</p>
                <p className="text-sm text-gray-600">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={notifPrefs?.[item.key as keyof typeof notifPrefs] as boolean ?? true}
                onChange={(e) => handleNotifToggle(item.key, e.target.checked)}
                className="w-5 h-5 text-blue-600 rounded"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Security */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center">
            <Lock className="w-5 h-5 text-red-600" />
          </div>
          <h2 className="text-xl font-semibold text-gray-900">Безопасность</h2>
        </div>
        <div className="space-y-4">
          <div className="flex items-center justify-between py-3 border-b border-gray-200">
            <div>
              <p className="font-medium text-gray-900">Сменить пароль</p>
              <p className="text-sm text-gray-600">Обновите пароль для безопасности</p>
            </div>
            <button
              className="text-sm text-blue-600 hover:underline"
              onClick={() => setShowPasswordForm(!showPasswordForm)}
            >
              {showPasswordForm ? 'Отмена' : 'Изменить'}
            </button>
          </div>

          {showPasswordForm && (
            <div className="bg-gray-50 rounded-lg p-4 space-y-3">
              <input
                type="password"
                placeholder="Текущий пароль"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
              <input
                type="password"
                placeholder="Новый пароль (мин. 8 символов)"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
              <button
                onClick={() => changePwdMutation.mutate()}
                disabled={changePwdMutation.isPending || newPwd.length < 8}
                className="px-4 py-2 bg-slate-700 text-white rounded-lg hover:bg-slate-800 text-sm disabled:opacity-50"
              >
                {changePwdMutation.isPending ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          )}

        </div>
      </div>

    </div>
  );
}
