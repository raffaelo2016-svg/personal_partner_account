import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ImagePlus, Info, Loader2, Plus, Smile, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { AdminEmojiItem } from '../api/emoji';
import {
  useAdminEmojis,
  useDeleteEmoji,
  useUpdateEmoji,
  useUploadEmoji,
} from '../hooks/useEmoji';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { getApiErrorMessage } from '../utils/apiError';
import {
  EMOJI_CODE_PATTERN,
  EMOJI_MAX_FILE_SIZE_LABEL,
  EMOJI_NAME_MAX_LENGTH,
  EMOJI_NAME_MIN_LENGTH,
  codeFromName,
  validateEmojiFile,
} from '../utils/emoji';

const EMPTY_FORM = { name: '', code: '', codeTouched: false, file: null as File | null };

function formatSize(size: number): string {
  return size < 1024 ? `${size} Б` : `${Math.max(1, Math.round(size / 1024))} КБ`;
}

export default function AdminEmoji() {
  const { data: emojis = [], isLoading, isError, refetch } = useAdminEmojis();
  const uploadEmoji = useUploadEmoji();
  const updateEmoji = useUpdateEmoji();
  const deleteEmoji = useDeleteEmoji();

  const [uploadOpen, setUploadOpen] = useState(false);
  const [name, setName] = useState(EMPTY_FORM.name);
  const [code, setCode] = useState(EMPTY_FORM.code);
  const [codeTouched, setCodeTouched] = useState(EMPTY_FORM.codeTouched);
  const [file, setFile] = useState<File | null>(EMPTY_FORM.file);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState('');
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminEmojiItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeCount = useMemo(() => emojis.filter((emoji) => emoji.is_active).length, [emojis]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!uploadOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !uploadEmoji.isPending) closeUpload();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [uploadOpen, uploadEmoji.isPending]);

  function resetForm() {
    setName(EMPTY_FORM.name);
    setCode(EMPTY_FORM.code);
    setCodeTouched(EMPTY_FORM.codeTouched);
    setFile(EMPTY_FORM.file);
    setFileError('');
    setFormError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function openUpload() {
    resetForm();
    setUploadOpen(true);
  }

  function closeUpload() {
    setUploadOpen(false);
    resetForm();
  }

  function handleNameChange(value: string) {
    setName(value);
    if (codeTouched) return;
    const generated = codeFromName(value);
    setCode(generated.length >= 2 ? generated : '');
  }

  function handleFileChange(files: FileList | null) {
    const next = files?.[0];
    if (!next) return;
    const error = validateEmojiFile(next);
    setFileError(error ?? '');
    setFile(next && !error ? next : null);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError('');
    const trimmedName = name.trim();
    const trimmedCode = code.trim();

    if (!file) {
      setFileError('Выберите файл изображения.');
      return;
    }
    if (trimmedName.length < EMOJI_NAME_MIN_LENGTH) {
      setFormError(`Название — минимум ${EMOJI_NAME_MIN_LENGTH} символа.`);
      return;
    }
    if (trimmedName.length > EMOJI_NAME_MAX_LENGTH) {
      setFormError(`Название — максимум ${EMOJI_NAME_MAX_LENGTH} символов.`);
      return;
    }
    if (trimmedCode && !EMOJI_CODE_PATTERN.test(trimmedCode)) {
      setFormError('Код: 2–32 символа, только латиница в нижнем регистре, цифры и подчёркивание.');
      return;
    }
    if (trimmedCode && emojis.some((emoji) => emoji.code === trimmedCode)) {
      setFormError('Такой код уже используется.');
      return;
    }

    uploadEmoji.mutate(
      { file, name: trimmedName, code: trimmedCode || undefined },
      {
        onSuccess: (created) => {
          toast.success(`Эмодзи :${created.code}: добавлен`);
          closeUpload();
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Не удалось загрузить эмодзи')),
      },
    );
  }

  function toggleActive(emoji: AdminEmojiItem) {
    updateEmoji.mutate(
      { id: emoji.id, payload: { is_active: !emoji.is_active } },
      {
        onError: (error) => toast.error(getApiErrorMessage(error, 'Не удалось изменить эмодзи')),
      },
    );
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    deleteEmoji.mutate(target.id, {
      onSuccess: () => toast.success('Эмодзи удалён'),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Не удалось удалить эмодзи')),
    });
    setDeleteTarget(null);
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-semibold text-gray-900">
            <Smile className="h-8 w-8 text-blue-600" />
            Эмодзи
          </h1>
          <p className="mt-2 text-gray-600">
            Фирменный набор ЮРИТЕХ для чата с партнёрами. Партнёры видят его вместе со стандартными эмодзи.
          </p>
        </div>
        <button
          type="button"
          onClick={openUpload}
          className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-white transition-colors hover:bg-blue-700"
        >
          <Plus className="h-5 w-5" />
          Добавить эмодзи
        </button>
      </div>

      <div className="flex gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4">
        <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-blue-600" />
        <div className="space-y-1 text-sm text-blue-900">
          <p className="font-medium">Требования к файлу</p>
          <p>
            PNG, WebP или GIF, квадратное изображение 128×128 px, вес — до {EMOJI_MAX_FILE_SIZE_LABEL}.
            В сообщении эмодзи выглядит как <span className="font-mono">:код:</span> — например,{' '}
            <span className="font-mono">:doc:</span>.
          </p>
        </div>
      </div>

      {!isLoading && !isError && (
        <div className="text-sm text-gray-500">
          Всего: {emojis.length} · активно: {activeCount}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto mb-2 h-8 w-8 text-red-500" />
          <p className="text-gray-700">Не удалось загрузить список эмодзи.</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-3 text-sm font-medium text-blue-600 hover:text-blue-700"
          >
            Повторить
          </button>
        </div>
      ) : emojis.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
          <ImagePlus className="mx-auto mb-3 h-10 w-10 text-gray-400" />
          <p className="font-medium text-gray-900">Пока нет фирменных эмодзи</p>
          <p className="mt-1 text-sm text-gray-500">
            Загрузите первый файл — он появится в чате у партнёров и администраторов.
          </p>
          <button
            type="button"
            onClick={openUpload}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-blue-200 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50"
          >
            <Plus className="h-4 w-4" />
            Добавить эмодзи
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {emojis.map((emoji) => {
            const toggling = updateEmoji.isPending && updateEmoji.variables?.id === emoji.id;
            return (
              <article
                key={emoji.id}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`grid h-16 w-16 flex-shrink-0 place-items-center rounded-xl bg-gray-50 ${
                      emoji.is_active ? '' : 'opacity-50'
                    }`}
                  >
                    <img src={emoji.url} alt={emoji.name} className="h-10 w-10 object-contain" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900" title={emoji.name}>
                      {emoji.name}
                    </p>
                    <p className="truncate font-mono text-xs text-gray-500">:{emoji.code}:</p>
                    <p className="mt-0.5 text-xs text-gray-400">
                      {emoji.mime_type.replace('image/', '').toUpperCase()} · {formatSize(emoji.size)}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={emoji.is_active}
                    aria-label={emoji.is_active ? `Скрыть ${emoji.name}` : `Показать ${emoji.name}`}
                    title={emoji.is_active ? 'Скрыть из чата' : 'Показать в чате'}
                    disabled={toggling}
                    onClick={() => toggleActive(emoji)}
                    className={`relative mt-1 inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      emoji.is_active ? 'bg-blue-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        emoji.is_active ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                      emoji.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {emoji.is_active ? 'Активно' : 'Скрыто'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(emoji)}
                    disabled={deleteEmoji.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Удалить
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emoji-upload-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 id="emoji-upload-title" className="text-lg font-semibold text-gray-900">
                  Новый эмодзи
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  PNG, WebP или GIF, 128×128 px, до {EMOJI_MAX_FILE_SIZE_LABEL}.
                </p>
              </div>
              <button
                type="button"
                onClick={closeUpload}
                disabled={uploadEmoji.isPending}
                aria-label="Закрыть"
                className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 flex items-center gap-4">
              <div className="grid h-16 w-16 flex-shrink-0 place-items-center rounded-xl border border-dashed border-gray-300 bg-gray-50">
                {previewUrl ? (
                  <img src={previewUrl} alt="Предпросмотр" className="h-10 w-10 object-contain" />
                ) : (
                  <ImagePlus className="h-6 w-6 text-gray-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <input
                  ref={fileInputRef}
                  id="emoji-file"
                  type="file"
                  accept="image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(event) => {
                    handleFileChange(event.target.files);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  {file ? 'Выбрать другой файл' : 'Выбрать файл'}
                </button>
                {file ? (
                  <p className="mt-1.5 truncate text-xs text-gray-500" title={file.name}>
                    {file.name} · {formatSize(file.size)}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-gray-400">Файл не выбран</p>
                )}
              </div>
            </div>
            {fileError && <p className="mb-3 text-sm text-red-600">{fileError}</p>}

            <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="emoji-name">
              Название
            </label>
            <input
              id="emoji-name"
              type="text"
              required
              minLength={EMOJI_NAME_MIN_LENGTH}
              maxLength={EMOJI_NAME_MAX_LENGTH}
              value={name}
              onChange={(event) => handleNameChange(event.target.value)}
              placeholder="Документ"
              className="mb-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="mb-4 text-xs text-gray-400">
              {name.length}/{EMOJI_NAME_MAX_LENGTH}. Так эмодзи подписан в подсказке при наведении.
            </p>

            <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="emoji-code">
              Код
            </label>
            <div className="flex items-center gap-1">
              <span className="text-sm text-gray-400">:</span>
              <input
                id="emoji-code"
                type="text"
                value={code}
                maxLength={32}
                onChange={(event) => {
                  setCode(event.target.value.toLowerCase());
                  setCodeTouched(true);
                }}
                placeholder="dokument"
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <span className="text-sm text-gray-400">:</span>
            </div>
            <p className="mt-1 text-xs text-gray-400">
              Сгенерирован из названия. Можно изменить: латиница, цифры и подчёркивание.
              {code ? ` В сообщении: :${code}:` : ' Если оставить пустым, сервер сгенерирует код сам.'}
            </p>

            {formError && <p className="mt-4 text-sm text-red-600">{formError}</p>}

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={closeUpload}
                disabled={uploadEmoji.isPending}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={uploadEmoji.isPending}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
              >
                {uploadEmoji.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Загрузить
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Удалить эмодзи?"
        description={
          deleteTarget
            ? `«${deleteTarget.name}» исчезнет из чата. В уже отправленных сообщениях код :${deleteTarget.code}: останется текстом.`
            : undefined
        }
        confirmText="Удалить"
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}
