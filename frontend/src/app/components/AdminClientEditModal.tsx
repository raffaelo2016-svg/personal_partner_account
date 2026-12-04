import { useEffect, useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientData, ClientUpdatePayload } from '../api/clients';
import { useUpdateAdminClientCard } from '../hooks/useClients';
import { PhoneField } from './PhoneField';
import { normalizePhoneForApi, validatePhoneFieldOptional } from '@/app/utils/phone';
import { clientFormSchema } from '@/app/schemas/client';
import { getApiErrorMessage } from '@/app/utils/apiError';
import CustomSelect from './ui/CustomSelect';
import DateInput from './ui/DateInput';
import { REGION_GROUPS, getCourtForRegion } from '../data/arbitrageCourts';

interface AdminClientEditModalProps {
  client: ClientData;
  onClose: () => void;
}

interface FormState {
  type: string;
  documentPreparationMode: 'uritech' | 'partner';
  fullName: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  region: string;
  arbitrageCourt: string;
  caseNumber: string;
  passportSeries: string;
  passportNumber: string;
  passportIssueDate: string;
  passportIssuedBy: string;
  registrationAddress: string;
  inn: string;
  snils: string;
}

function formatSnils(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  const first = digits.slice(0, 3);
  const second = digits.slice(3, 6);
  const third = digits.slice(6, 9);
  const control = digits.slice(9, 11);

  let formatted = first;
  if (second) formatted += `-${second}`;
  if (third) formatted += `-${third}`;
  if (control) formatted += ` ${control}`;
  return formatted;
}

function initialForm(client: ClientData): FormState {
  return {
    type: client.type || 'before_court',
    documentPreparationMode: client.document_preparation_mode || 'uritech',
    fullName: client.full_name || '',
    dateOfBirth: client.date_of_birth?.slice(0, 10) || '',
    phone: client.phone || '',
    email: client.email || '',
    region: client.region || '',
    arbitrageCourt: client.arbitrage_court || '',
    caseNumber: client.case_number || '',
    passportSeries: client.passport_series || '',
    passportNumber: client.passport_number || '',
    passportIssueDate: client.passport_issue_date?.slice(0, 10) || '',
    passportIssuedBy: client.passport_issued_by || '',
    registrationAddress: client.registration_address || '',
    inn: client.inn || '',
    snils: formatSnils(client.snils || ''),
  };
}

const inputClass =
  'w-full rounded-lg border border-gray-300 px-4 py-2 text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

export default function AdminClientEditModal({ client, onClose }: AdminClientEditModalProps) {
  const [form, setForm] = useState<FormState>(() => initialForm(client));
  const [fullNameError, setFullNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [emailError, setEmailError] = useState('');
  const updateClient = useUpdateAdminClientCard();

  const isSaving = updateClient.isPending;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isSaving, onClose]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleRegionChange = (region: string) => {
    const court = getCourtForRegion(region);
    setForm((current) => ({
      ...current,
      region,
      arbitrageCourt: court ? `[${court.code}] ${court.name}` : '',
    }));
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFullNameError('');
    setPhoneError('');
    setEmailError('');

    if (!form.fullName.trim()) {
      setFullNameError('Обязательное поле');
      return;
    }

    const parsed = clientFormSchema.safeParse({
      fullName: form.fullName.trim(),
      email: form.email,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'fullName') setFullNameError(issue.message);
        if (issue.path[0] === 'email') setEmailError(issue.message);
      }
      return;
    }

    const phoneErr = validatePhoneFieldOptional(form.phone);
    if (phoneErr) {
      setPhoneError(phoneErr);
      return;
    }

    const payload: ClientUpdatePayload = {
      type: form.type,
      document_preparation_mode: form.documentPreparationMode,
      full_name: parsed.data.fullName.trim(),
      date_of_birth: form.dateOfBirth || null,
      phone: normalizePhoneForApi(form.phone),
      email: parsed.data.email?.trim() || null,
      region: form.region || null,
      arbitrage_court: form.arbitrageCourt.trim() || null,
      case_number: form.caseNumber.trim() || null,
      passport_series: form.passportSeries.trim() || null,
      passport_number: form.passportNumber.trim() || null,
      passport_issue_date: form.passportIssueDate || null,
      passport_issued_by: form.passportIssuedBy.trim() || null,
      registration_address: form.registrationAddress.trim() || null,
      inn: form.inn.trim() || null,
      snils: form.snils.trim() || null,
    };

    updateClient.mutate(
      { id: client.id, data: payload },
      {
        onSuccess: () => {
          toast.success('Данные клиента сохранены');
          onClose();
        },
        onError: (error) => {
          toast.error(getApiErrorMessage(error, 'Не удалось сохранить данные клиента'));
        },
      },
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
      onClick={isSaving ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-client-edit-title"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-gray-200 p-6">
          <div>
            <h2 id="admin-client-edit-title" className="text-2xl font-semibold text-gray-900">
              Данные клиента
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Правка доступна суперадминистратору. Изменения сохраняются только в кабинете.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Закрыть"
            className="p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 disabled:opacity-50"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6">
            <section className="space-y-4">
              <h3 className="text-lg font-semibold text-gray-900">Основное</h3>

              <div>
                <span className={labelClass}>Тип клиента</span>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { value: 'before_court', label: 'До подачи в суд' },
                    { value: 'in_court', label: 'В суде' },
                  ].map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-center gap-3 rounded-lg border-2 px-4 py-3 transition-colors ${
                        form.type === option.value
                          ? 'border-blue-500 bg-blue-50'
                          : 'border-gray-200 hover:border-blue-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="client-type"
                        value={option.value}
                        checked={form.type === option.value}
                        onChange={() => set('type', option.value)}
                        className="h-4 w-4"
                      />
                      <span className="text-sm font-medium text-gray-900">{option.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {form.type === 'before_court' ? (
                <div>
                  <span className={labelClass}>Кто готовит документы</span>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      { value: 'uritech', label: 'ЮРИТЕХ' },
                      { value: 'partner', label: 'Партнёр' },
                    ].map((option) => (
                      <label
                        key={option.value}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border-2 px-4 py-3 transition-colors ${
                          form.documentPreparationMode === option.value
                            ? 'border-blue-500 bg-blue-50'
                            : 'border-gray-200 hover:border-blue-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="document-preparation-mode"
                          value={option.value}
                          checked={form.documentPreparationMode === option.value}
                          onChange={() => set('documentPreparationMode', option.value as 'uritech' | 'partner')}
                          className="h-4 w-4"
                        />
                        <span className="text-sm font-medium text-gray-900">{option.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="admin-client-full-name" className={labelClass}>
                    ФИО <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="admin-client-full-name"
                    type="text"
                    value={form.fullName}
                    onChange={(event) => {
                      set('fullName', event.target.value);
                      setFullNameError('');
                    }}
                    maxLength={255}
                    className={`${inputClass} ${fullNameError ? 'border-red-500' : ''}`}
                  />
                  {fullNameError ? <p className="mt-1 text-sm text-red-500">{fullNameError}</p> : null}
                </div>

                <div>
                  <span className={labelClass}>Дата рождения</span>
                  <DateInput
                    value={form.dateOfBirth}
                    onChange={(value) => set('dateOfBirth', value)}
                  />
                </div>

                <div>
                  <label htmlFor="admin-client-email" className={labelClass}>
                    Email
                  </label>
                  <input
                    id="admin-client-email"
                    type="email"
                    value={form.email}
                    onChange={(event) => {
                      set('email', event.target.value);
                      setEmailError('');
                    }}
                    maxLength={255}
                    className={`${inputClass} ${emailError ? 'border-red-500' : ''}`}
                  />
                  {emailError ? <p className="mt-1 text-sm text-red-500">{emailError}</p> : null}
                </div>

                <div className="sm:col-span-2">
                  <PhoneField
                    id="admin-client-phone"
                    label="Телефон"
                    value={form.phone}
                    onChange={(value) => {
                      set('phone', value);
                      setPhoneError('');
                    }}
                    error={phoneError}
                    onClearError={() => setPhoneError('')}
                    hintId="admin-client-phone-hint"
                  />
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-lg font-semibold text-gray-900">Паспорт и документы</h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="admin-client-passport-series" className={labelClass}>
                    Серия паспорта
                  </label>
                  <input
                    id="admin-client-passport-series"
                    type="text"
                    inputMode="numeric"
                    value={form.passportSeries}
                    onChange={(event) =>
                      set('passportSeries', event.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    maxLength={4}
                    placeholder="1234"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="admin-client-passport-number" className={labelClass}>
                    Номер паспорта
                  </label>
                  <input
                    id="admin-client-passport-number"
                    type="text"
                    inputMode="numeric"
                    value={form.passportNumber}
                    onChange={(event) =>
                      set('passportNumber', event.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    maxLength={6}
                    placeholder="567890"
                    className={inputClass}
                  />
                </div>

                <div>
                  <span className={labelClass}>Дата выдачи</span>
                  <DateInput
                    value={form.passportIssueDate}
                    onChange={(value) => set('passportIssueDate', value)}
                  />
                </div>

                <div>
                  <label htmlFor="admin-client-inn" className={labelClass}>
                    ИНН
                  </label>
                  <input
                    id="admin-client-inn"
                    type="text"
                    inputMode="numeric"
                    value={form.inn}
                    onChange={(event) => set('inn', event.target.value.replace(/\D/g, '').slice(0, 12))}
                    maxLength={12}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="admin-client-snils" className={labelClass}>
                    СНИЛС
                  </label>
                  <input
                    id="admin-client-snils"
                    type="text"
                    inputMode="numeric"
                    value={form.snils}
                    onChange={(event) => set('snils', formatSnils(event.target.value))}
                    maxLength={14}
                    placeholder="123-456-789 00"
                    className={inputClass}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="admin-client-passport-issued-by" className={labelClass}>
                    Кем выдан
                  </label>
                  <input
                    id="admin-client-passport-issued-by"
                    type="text"
                    value={form.passportIssuedBy}
                    onChange={(event) => set('passportIssuedBy', event.target.value)}
                    className={inputClass}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="admin-client-registration-address" className={labelClass}>
                    Адрес регистрации
                  </label>
                  <input
                    id="admin-client-registration-address"
                    type="text"
                    value={form.registrationAddress}
                    onChange={(event) => set('registrationAddress', event.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-lg font-semibold text-gray-900">Суд</h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="admin-client-region" className={labelClass}>
                    Регион
                  </label>
                  <CustomSelect
                    id="admin-client-region"
                    searchable
                    value={form.region}
                    onChange={handleRegionChange}
                    groups={REGION_GROUPS.map((group) => ({
                      label: group.district,
                      options: group.regions.map((region) => ({
                        value: region.name,
                        label: region.name,
                      })),
                    }))}
                    placeholder="Выберите регион"
                  />
                </div>

                <div>
                  <label htmlFor="admin-client-case-number" className={labelClass}>
                    Номер дела
                  </label>
                  <input
                    id="admin-client-case-number"
                    type="text"
                    value={form.caseNumber}
                    onChange={(event) => set('caseNumber', event.target.value)}
                    maxLength={50}
                    placeholder="А08-1234/2026"
                    className={inputClass}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="admin-client-court" className={labelClass}>
                    Арбитражный суд
                  </label>
                  <input
                    id="admin-client-court"
                    type="text"
                    value={form.arbitrageCourt}
                    onChange={(event) => set('arbitrageCourt', event.target.value)}
                    maxLength={255}
                    className={inputClass}
                  />
                </div>
              </div>
            </section>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-gray-200 p-6 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {isSaving ? 'Сохранение...' : 'Сохранить'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
