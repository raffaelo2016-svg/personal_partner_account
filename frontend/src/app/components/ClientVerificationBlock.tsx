import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Check, Loader2, Pencil, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientData } from '../api/clients';
import { useSetClientVerification } from '../hooks/useClientVerifications';
import { formatDateTime } from '@/app/utils/formatDate';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import { getApiErrorMessage } from '@/app/utils/apiError';

interface Props {
  client: ClientData;
  canVerify: boolean;
}

export default function ClientVerificationBlock({ client, canVerify }: Props) {
  const tz = useTimezone();
  const [showCheckForm, setShowCheckForm] = useState(false);
  const [isEditingComment, setIsEditingComment] = useState(false);
  const [commentDraft, setCommentDraft] = useState(client.verification?.comment ?? '');
  const mutation = useSetClientVerification();

  if (!canVerify) return null;

  const verification = client.verification;

  const startCheck = () => {
    setCommentDraft('');
    setShowCheckForm(true);
  };

  const startCommentEdit = () => {
    setCommentDraft(verification?.comment ?? '');
    setIsEditingComment(true);
  };

  const submitCheck = () => {
    mutation.mutate(
      { clientId: client.id, checked: true, comment: commentDraft.trim() || null },
      {
        onSuccess: () => {
          setShowCheckForm(false);
          setIsEditingComment(false);
          toast.success('Клиент отмечен проверенным');
        },
        onError: (error) => toast.error(getApiErrorMessage(error)),
      },
    );
  };

  const submitComment = () => {
    mutation.mutate(
      { clientId: client.id, checked: true, comment: commentDraft.trim() || null },
      {
        onSuccess: () => {
          setIsEditingComment(false);
          toast.success('Комментарий сохранён');
        },
        onError: (error) => toast.error(getApiErrorMessage(error)),
      },
    );
  };

  const removeCheck = () => {
    if (!window.confirm('Снять отметку «Проверен»? Комментарий тоже удалится.')) return;
    mutation.mutate(
      { clientId: client.id, checked: false, comment: null },
      {
        onSuccess: () => {
          setIsEditingComment(false);
          toast.success('Отметка снята');
        },
        onError: (error) => toast.error(getApiErrorMessage(error)),
      },
    );
  };

  if (verification) {
    return (
      <section className="rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold text-emerald-950">Клиент проверен</p>
              <p className="mt-0.5 text-sm text-emerald-800">
                {formatDateTime(verification.checked_at, tz)} ·{' '}
                {verification.checked_by_name || 'Администратор'}
              </p>
              {verification.comment && !isEditingComment && (
                <p className="mt-1 max-w-2xl whitespace-pre-wrap text-sm text-emerald-900">
                  Комментарий: «{verification.comment}»
                </p>
              )}
            </div>
          </div>
          {!isEditingComment && (
            <div className="flex items-center gap-4 text-sm">
              <button
                type="button"
                onClick={startCommentEdit}
                className="inline-flex items-center gap-1 font-medium text-emerald-800 hover:underline"
              >
                <Pencil className="h-3.5 w-3.5" />
                {verification.comment ? 'Изменить комментарий' : 'Добавить комментарий'}
              </button>
              <span className="h-4 w-px bg-emerald-200" />
              <button
                type="button"
                onClick={removeCheck}
                disabled={mutation.isPending}
                className="font-medium text-emerald-800 hover:underline disabled:opacity-50"
              >
                Снять отметку
              </button>
              <span className="h-4 w-px bg-emerald-200" />
              <Link
                to="/admin/clients/verification"
                className="inline-flex items-center gap-1 font-medium text-emerald-900 hover:underline"
              >
                Следующий непроверенный <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          )}
        </div>

        {isEditingComment && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-white p-3">
            <textarea
              value={commentDraft}
              onChange={(event) => setCommentDraft(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="Комментарий к проверке (необязательно)"
              className="w-full resize-none rounded-lg border border-gray-300 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditingComment(false)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={submitComment}
                disabled={mutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Сохранить
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gray-100 text-gray-500">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="font-semibold text-gray-900">Клиент ещё не проверен</p>
            <p className="text-sm text-gray-500">
              Отметьте, когда сверите данные карточки с картотекой арбитражных дел.
            </p>
          </div>
        </div>
        {!showCheckForm && (
          <button
            type="button"
            onClick={startCheck}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Check className="h-4 w-4" />
            Отметить проверенным
          </button>
        )}
      </div>

      {showCheckForm && (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <textarea
            value={commentDraft}
            onChange={(event) => setCommentDraft(event.target.value)}
            rows={3}
            maxLength={1000}
            autoFocus
            placeholder="Комментарий к проверке (необязательно)"
            className="w-full resize-none rounded-lg border border-gray-300 bg-white p-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCheckForm(false)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={submitCheck}
              disabled={mutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {mutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Сохранить и отметить
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
