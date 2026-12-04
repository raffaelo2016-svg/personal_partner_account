import { useState } from 'react';
import { Navigate } from 'react-router';
import { Archive, Loader2, Pencil, Plus, RotateCcw, Trash2, UserSearch, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  useArbitrationManagers,
  useCreateArbitrationManager,
  useDeleteArbitrationManager,
  useRestoreArbitrationManager,
  useUpdateArbitrationManager,
} from '../hooks/useArbitrationManagers';
import { useAuthStore } from '../store/authStore';
import { getApiErrorMessage } from '../utils/apiError';
import type { ArbitrationManager } from '../api/arbitrationManagers';

interface FormState {
  id: string | null;
  full_name: string;
  sro: string;
  phone: string;
  email: string;
}

const EMPTY_FORM: FormState = { id: null, full_name: '', sro: '', phone: '', email: '' };

function toForm(manager: ArbitrationManager): FormState {
  return {
    id: manager.id,
    full_name: manager.full_name,
    sro: manager.sro ?? '',
    phone: manager.phone ?? '',
    email: manager.email ?? '',
  };
}

export default function AdminArbitrationManagers() {
  const currentUser = useAuthStore((s) => s.user);
  const isSuperAdmin = !currentUser || currentUser.role === 'super_admin';
  const [includeArchived, setIncludeArchived] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);

  // Обычному администратору справочник здесь не нужен: он сразу уходит на дашборд.
  const managersQuery = useArbitrationManagers(includeArchived, isSuperAdmin);
  const createManager = useCreateArbitrationManager();
  const updateManager = useUpdateArbitrationManager();
  const deleteManager = useDeleteArbitrationManager();
  const restoreManager = useRestoreArbitrationManager();

  if (currentUser && currentUser.role !== 'super_admin') {
    return <Navigate to="/admin" replace />;
  }

  const managers = managersQuery.data ?? [];
  const activeCount = managers.filter((manager) => !manager.is_archived).length;
  const isSaving = createManager.isPending || updateManager.isPending;

  const closeForm = () => setForm(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const payload = {
      full_name: form.full_name.trim(),
      sro: form.sro.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
    };
    if (!payload.full_name) {
      toast.error('Укажите ФИО управляющего');
      return;
    }
    try {
      if (form.id) {
        await updateManager.mutateAsync({ id: form.id, payload });
        toast.success('Данные управляющего обновлены');
      } else {
        await createManager.mutateAsync(payload);
        toast.success('Управляющий добавлен в справочник');
      }
      closeForm();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Не удалось сохранить управляющего'));
    }
  };

  const handleDelete = async (manager: ArbitrationManager) => {
    const confirmation = manager.clients_count
      ? `За управляющим закреплено клиентов: ${manager.clients_count}. Запись уйдёт в архив: из выбора пропадёт, но в карточках останется.`
      : 'Удалить управляющего из справочника?';
    if (!window.confirm(confirmation)) return;
    try {
      const result = await deleteManager.mutateAsync(manager.id);
      if (result.action === 'archived') {
        toast.success('Управляющий отправлен в архив');
        setIncludeArchived(true);
      } else {
        toast.success('Управляющий удалён из справочника');
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Не удалось удалить управляющего'));
    }
  };

  const handleRestore = async (manager: ArbitrationManager) => {
    try {
      await restoreManager.mutateAsync(manager.id);
      toast.success('Управляющий снова доступен для выбора');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Не удалось вернуть управляющего из архива'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Арбитражные управляющие</h1>
          <p className="mt-1 text-sm text-gray-500">
            Справочник для выбора в карточке клиента. Менять может только супер-администратор.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setForm({ ...EMPTY_FORM })}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          Добавить управляющего
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm">
        <div className="text-gray-600">
          В справочнике: <span className="font-semibold text-gray-900">{activeCount}</span> активных
          {includeArchived && (
            <>
              {', '}
              <span className="font-semibold text-gray-900">
                {managers.filter((manager) => manager.is_archived).length}
              </span>{' '}
              в архиве
            </>
          )}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-gray-700">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => setIncludeArchived(event.target.checked)}
            className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          Показать архив
        </label>
      </div>

      {managersQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-12 text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          Загрузка...
        </div>
      ) : managersQuery.isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Не удалось загрузить справочник. Обновите страницу.
        </div>
      ) : managers.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-12 text-center">
          <UserSearch className="mx-auto h-12 w-12 text-gray-300" />
          <p className="mt-3 text-sm text-gray-600">
            Справочник пуст. Добавьте управляющего — он появится в карточках клиентов.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {managers.map((manager) => (
            <article
              key={manager.id}
              className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base font-medium text-gray-900">{manager.full_name}</p>
                    {manager.is_archived && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                        <Archive className="h-3 w-3" />В архиве
                      </span>
                    )}
                  </div>
                  <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    <div className="flex gap-2">
                      <dt className="text-gray-500">СРО:</dt>
                      <dd className="text-gray-900">{manager.sro || '—'}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-gray-500">Телефон:</dt>
                      <dd className="text-gray-900">
                        {manager.phone ? (
                          <a href={`tel:${manager.phone}`} className="hover:underline">
                            {manager.phone}
                          </a>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div className="flex min-w-0 gap-2">
                      <dt className="text-gray-500">Почта:</dt>
                      <dd className="min-w-0 truncate text-gray-900">
                        {manager.email ? (
                          <a href={`mailto:${manager.email}`} className="hover:underline">
                            {manager.email}
                          </a>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-gray-500">Клиентов:</dt>
                      <dd className="text-gray-900">{manager.clients_count}</dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setForm(toForm(manager))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <Pencil className="h-4 w-4" />
                    Изменить
                  </button>
                  {manager.is_archived ? (
                    <button
                      type="button"
                      onClick={() => handleRestore(manager)}
                      disabled={restoreManager.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Вернуть из архива
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDelete(manager)}
                      disabled={deleteManager.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                      Удалить
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {form && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="arbitration-manager-form-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 id="arbitration-manager-form-title" className="text-lg font-semibold text-gray-900">
                  {form.id ? 'Изменить управляющего' : 'Новый арбитражный управляющий'}
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  Эти данные увидит администратор при выборе в карточке клиента.
                </p>
              </div>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Закрыть"
                className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  ФИО <span className="text-red-500">*</span>
                </span>
                <input
                  type="text"
                  required
                  maxLength={255}
                  value={form.full_name}
                  onChange={(event) => setForm({ ...form, full_name: event.target.value })}
                  placeholder="Иванов Иван Иванович"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">СРО</span>
                <input
                  type="text"
                  maxLength={255}
                  value={form.sro}
                  onChange={(event) => setForm({ ...form, sro: event.target.value })}
                  placeholder="СРО «ПроРешение»"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">Телефон</span>
                  <input
                    type="tel"
                    maxLength={50}
                    value={form.phone}
                    onChange={(event) => setForm({ ...form, phone: event.target.value })}
                    placeholder="+7 900 000-00-00"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">Почта</span>
                  <input
                    type="email"
                    maxLength={255}
                    value={form.email}
                    onChange={(event) => setForm({ ...form, email: event.target.value })}
                    placeholder="au@example.ru"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </label>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeForm}
                disabled={isSaving}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                Сохранить
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
