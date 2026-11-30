import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Camera, Loader2, MessageSquare, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import Avatar from '@/app/components/Avatar';
import { useAuthStore } from '@/app/store/authStore';
import {
  useDeleteAvatar,
  useMyManager,
  useMyProfile,
  useUpdateMyProfile,
  useUploadAvatar,
} from '@/app/hooks/useProfile';
import { getApiErrorMessage } from '@/app/utils/apiError';
import {
  centerCropSquareJpeg,
  squareJpegFile,
  validateAvatarFile,
} from '@/app/utils/imageCrop';
import type { ProfileData, ProfileUpdatePayload } from '@/app/api/profile';

const BIO_LIMIT = 280;
const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30';
const SECONDARY_BUTTON_CLASS =
  'inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARY_BUTTON_CLASS =
  'inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50';

interface ProfileForm {
  full_name: string;
  position: string;
  phone: string;
  bio: string;
  working_hours: string;
  telegram: string;
  whatsapp: string;
}

const EMPTY_FORM: ProfileForm = {
  full_name: '',
  position: '',
  phone: '',
  bio: '',
  working_hours: '',
  telegram: '',
  whatsapp: '',
};

function toForm(profile: ProfileData): ProfileForm {
  return {
    full_name: profile.full_name ?? '',
    position: profile.position ?? '',
    phone: profile.phone ?? '',
    bio: profile.bio ?? '',
    working_hours: profile.working_hours ?? '',
    telegram: profile.telegram ?? '',
    whatsapp: profile.whatsapp ?? '',
  };
}

function normalizeValue(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function toPayload(form: ProfileForm): ProfileUpdatePayload {
  return {
    full_name: normalizeValue(form.full_name),
    position: normalizeValue(form.position),
    phone: normalizeValue(form.phone),
    bio: normalizeValue(form.bio),
    working_hours: normalizeValue(form.working_hours),
    telegram: normalizeValue(form.telegram),
    whatsapp: normalizeValue(form.whatsapp),
  };
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-gray-700">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-gray-400">{hint}</p>}
    </div>
  );
}

export default function Profile() {
  const authUser = useAuthStore((s) => s.user);
  const { data: profile, isLoading, isError } = useMyProfile();
  const isPartner = (profile?.role ?? authUser?.role) === 'partner';
  const { data: manager } = useMyManager(isPartner);
  const updateProfile = useUpdateMyProfile();
  const uploadAvatar = useUploadAvatar();
  const deleteAvatar = useDeleteAvatar();

  const [form, setForm] = useState<ProfileForm>(EMPTY_FORM);
  const [preview, setPreview] = useState<{ url: string; file: File } | null>(null);
  const [avatarProcessing, setAvatarProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedProfileId = useRef<string | null>(null);

  // Заполняем форму один раз при загрузке профиля. Повторные обновления кэша
  // (например, после загрузки фото) не должны затирать несохранённые правки.
  useEffect(() => {
    if (!profile || loadedProfileId.current === profile.id) return;
    loadedProfileId.current = profile.id;
    setForm(toForm(profile));
  }, [profile]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  if (isLoading) {
    return (
      <div className={isPartner ? 'p-8' : ''}>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      </div>
    );
  }

  if (isError || !profile) {
    return (
      <div className={isPartner ? 'p-8' : ''}>
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center">
          <p className="text-gray-900 font-medium">Не удалось загрузить профиль</p>
          <p className="mt-1 text-sm text-gray-500">Обновите страницу или попробуйте позже.</p>
        </div>
      </div>
    );
  }

  const payload = toPayload(form);
  const initialPayload = toPayload(toForm(profile));
  const isDirty = JSON.stringify(payload) !== JSON.stringify(initialPayload);

  const setField = (field: keyof ProfileForm, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleAvatarPick = async (file: File | undefined) => {
    if (!file) return;
    const validationError = validateAvatarFile(file);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    setAvatarProcessing(true);
    try {
      const cropped = await centerCropSquareJpeg(file);
      setPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { url: URL.createObjectURL(cropped), file: squareJpegFile(cropped) };
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось обработать фото');
    } finally {
      setAvatarProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAvatarSave = () => {
    if (!preview) return;
    uploadAvatar.mutate(preview.file, {
      onSuccess: () => {
        toast.success('Фото профиля обновлено');
        setPreview(null);
      },
      onError: (error) => toast.error(getApiErrorMessage(error)),
    });
  };

  const handleAvatarRemove = () => {
    if (!window.confirm('Удалить фото профиля?')) return;
    deleteAvatar.mutate(undefined, {
      onSuccess: () => {
        setPreview(null);
        toast.success('Фото профиля удалено');
      },
      onError: (error) => toast.error(getApiErrorMessage(error)),
    });
  };

  const handleSave = () => {
    if (form.bio.length > BIO_LIMIT) {
      toast.error(`«О себе» — не больше ${BIO_LIMIT} символов`);
      return;
    }
    updateProfile.mutate(payload, {
      onSuccess: (updated) => {
        setForm(toForm(updated));
        toast.success('Профиль сохранён');
      },
      onError: (error) => toast.error(getApiErrorMessage(error)),
    });
  };

  const bioLeft = BIO_LIMIT - form.bio.length;
  const avatarBusy = avatarProcessing || uploadAvatar.isPending || deleteAvatar.isPending;

  return (
    <div className={isPartner ? 'p-8 space-y-6' : 'space-y-6'}>
      <div>
        <h1 className="text-3xl font-semibold text-gray-900">Профиль</h1>
        <p className="mt-2 text-gray-600">
          {isPartner
            ? 'Так вас видят администратор и коллеги в чате и карточках'
            : 'Так вас видят партнёры в чате и карточках'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <Avatar
                src={preview?.url ?? profile.avatar_url}
                name={profile.full_name}
                fallbackText={profile.email}
                size="xl"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold text-gray-900">
                  {profile.full_name?.trim() || 'Имя не заполнено'}
                </p>
                <p className="truncate text-sm text-gray-500">{profile.email}</p>
                {profile.position?.trim() && (
                  <p className="mt-0.5 truncate text-sm text-gray-600">{profile.position}</p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(event) => void handleAvatarPick(event.target.files?.[0])}
                  />
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_CLASS}
                    onClick={() => fileInputRef.current?.click()}
                    disabled={avatarBusy}
                  >
                    {avatarProcessing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                    {preview ? 'Выбрать другое' : 'Загрузить фото'}
                  </button>

                  {preview && (
                    <button
                      type="button"
                      className={PRIMARY_BUTTON_CLASS}
                      onClick={handleAvatarSave}
                      disabled={uploadAvatar.isPending}
                    >
                      {uploadAvatar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      Сохранить фото
                    </button>
                  )}

                  {preview && (
                    <button
                      type="button"
                      className={SECONDARY_BUTTON_CLASS}
                      onClick={() => {
                        URL.revokeObjectURL(preview.url);
                        setPreview(null);
                      }}
                      disabled={uploadAvatar.isPending}
                    >
                      Отмена
                    </button>
                  )}

                  {!preview && profile.avatar_url && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                      onClick={handleAvatarRemove}
                      disabled={avatarBusy}
                    >
                      {deleteAvatar.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      Удалить фото
                    </button>
                  )}
                </div>
                <p className="mt-2 text-xs text-gray-400">
                  JPEG, PNG или WebP до 5 МБ. Фото автоматически обрежется до квадрата.
                </p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="ФИО" htmlFor="profile-full-name" hint="Как к вам обращаться">
                <input
                  id="profile-full-name"
                  type="text"
                  value={form.full_name}
                  maxLength={255}
                  onChange={(event) => setField('full_name', event.target.value)}
                  placeholder="Имя и фамилия"
                  className={INPUT_CLASS}
                />
              </Field>

              <Field label="Должность" htmlFor="profile-position" hint="Например, персональный администратор">
                <input
                  id="profile-position"
                  type="text"
                  value={form.position}
                  maxLength={120}
                  onChange={(event) => setField('position', event.target.value)}
                  placeholder="Должность"
                  className={INPUT_CLASS}
                />
              </Field>

              <Field label="Телефон" htmlFor="profile-phone">
                <input
                  id="profile-phone"
                  type="tel"
                  value={form.phone}
                  maxLength={30}
                  onChange={(event) => setField('phone', event.target.value)}
                  placeholder="+7 (900) 000-00-00"
                  className={INPUT_CLASS}
                />
              </Field>

              <Field label="Часы работы" htmlFor="profile-working-hours" hint="Когда вам можно писать">
                <input
                  id="profile-working-hours"
                  type="text"
                  value={form.working_hours}
                  maxLength={120}
                  onChange={(event) => setField('working_hours', event.target.value)}
                  placeholder="Пн–Пт, 9:00–18:00 (МСК)"
                  className={INPUT_CLASS}
                />
              </Field>

              <Field label="Telegram" htmlFor="profile-telegram">
                <input
                  id="profile-telegram"
                  type="text"
                  value={form.telegram}
                  maxLength={120}
                  onChange={(event) => setField('telegram', event.target.value)}
                  placeholder="@nickname"
                  className={INPUT_CLASS}
                />
              </Field>

              <Field label="WhatsApp" htmlFor="profile-whatsapp">
                <input
                  id="profile-whatsapp"
                  type="tel"
                  value={form.whatsapp}
                  maxLength={30}
                  onChange={(event) => setField('whatsapp', event.target.value)}
                  placeholder="+7 (900) 000-00-00"
                  className={INPUT_CLASS}
                />
              </Field>
            </div>

            <div className="mt-4">
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="profile-bio" className="text-sm font-medium text-gray-700">
                  О себе
                </label>
                <span className={`text-xs ${bioLeft < 0 ? 'text-red-600' : 'text-gray-400'}`}>
                  {form.bio.length}/{BIO_LIMIT}
                </span>
              </div>
              <textarea
                id="profile-bio"
                value={form.bio}
                maxLength={BIO_LIMIT}
                rows={5}
                onChange={(event) => setField('bio', event.target.value)}
                placeholder="Коротко: чем помогаете, как быстро отвечаете, что важно знать партнёру"
                className={`${INPUT_CLASS} resize-none`}
              />
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-gray-100 pt-4">
              {isDirty && !updateProfile.isPending && (
                <span className="text-xs text-gray-400">Есть несохранённые изменения</span>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={!isDirty || updateProfile.isPending}
                className={PRIMARY_BUTTON_CLASS}
              >
                {updateProfile.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Сохранить
              </button>
            </div>
          </section>

          {isPartner && (
            <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-gray-900">Компания</h2>
              <p className="mt-1 text-sm text-gray-500">
                Эти данные меняет администратор — они указаны в договоре и карточке партнёра.
              </p>
              <dl className="mt-4 space-y-3">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-gray-400">Название</dt>
                  <dd className="text-sm text-gray-900">{profile.company_name?.trim() || '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-gray-400">ИНН</dt>
                  <dd className="text-sm text-gray-900">{profile.company_inn?.trim() || '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-gray-400">Регион</dt>
                  <dd className="text-sm text-gray-900">{profile.region?.trim() || '—'}</dd>
                </div>
              </dl>
            </section>
          )}
        </div>

        <div className="space-y-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
                <MessageSquare className="h-4 w-4" />
              </div>
              <h2 className="text-lg font-semibold text-gray-900">Чат</h2>
            </div>

            {isPartner ? (
              <>
                {manager ? (
                  <div className="flex items-start gap-3">
                    <Avatar
                      src={manager.avatar_url}
                      name={manager.full_name}
                      fallbackText="А"
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">
                        {manager.full_name?.trim() || 'Администратор'}
                      </p>
                      <p className="truncate text-sm text-gray-500">
                        {manager.position?.trim() || 'Персональный администратор'}
                      </p>
                      {manager.working_hours?.trim() && (
                        <p className="mt-1 text-xs text-gray-400">
                          Работает: {manager.working_hours}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-600">
                    Персональный администратор ещё не закреплён. Напишите в чат — мы поможем.
                  </p>
                )}
                <Link to="/dashboard/chat" className={`${PRIMARY_BUTTON_CLASS} mt-4`}>
                  Открыть чат
                </Link>
              </>
            ) : (
              <>
                <p className="text-sm text-gray-600">
                  Партнёры видят ваше имя, должность, часы работы и фото в шапке чата.
                </p>
                <Link to="/admin/chat" className={`${PRIMARY_BUTTON_CLASS} mt-4`}>
                  Перейти в чат
                </Link>
              </>
            )}
          </section>

          <section className="rounded-xl border border-blue-100 bg-blue-50/50 p-5">
            <p className="text-sm font-medium text-blue-900">Зачем это нужно</p>
            <p className="mt-1 text-sm text-blue-800/80">
              {isPartner
                ? 'Заполненный профиль помогает администратору быстрее отвечать, а вам — видеть, к кому обращаться.'
                : 'Партнёр в чате видит ваши фото, должность и часы работы — так общение понятнее и теплее.'}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
