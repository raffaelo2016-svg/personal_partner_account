import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, X } from 'lucide-react';
import { getProgram, hideProgramBanner, joinProgram, type ProgramState } from '../api/agent';
import { useAuthStore } from '../store/authStore';

export function useProgram() {
  const user = useAuthStore(s => s.user);
  const key = ['partner-program', user?.id];
  const query = useQuery({
    queryKey: key, queryFn: getProgram, enabled: user?.role === 'partner', retry: 1,
  });
  return { ...query, key };
}

const button = 'inline-flex items-center justify-center gap-3 rounded-xl bg-blue-700 px-6 py-3 font-semibold text-white hover:bg-blue-800 disabled:opacity-60';

export function AgentEntry() {
  const { data, isError, refetch } = useProgram();
  if (isError) return <button onClick={() => refetch()}>Не удалось загрузить программу. Попробовать снова</button>;
  if (!data) return <p role="status">Загружаем условия…</p>;
  if (data.status === 'active') return <Navigate replace to="/agent" />;
  if (data.status === 'blocked') return <p className="p-6">Доступ к агентской программе приостановлен. Обратитесь в поддержку.</p>;
  if (data.news_id) return <Navigate replace to={'/dashboard/news/' + data.news_id} />;
  return <div className="mx-auto max-w-2xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Агентская программа</h1>
    <p>Приглашайте юристов и юридические компании по персональной ссылке. Ссылка и статистика появятся в кабинете агента. Доступ к кабинету партнёра сохранится.</p>
    <a className="block text-blue-700 underline" href="/materials/agent-program.pdf" target="_blank" rel="noreferrer">Условия программы (PDF)</a>
    <JoinAgent />
  </div>;
}

export function JoinAgent() {
  const { data, key } = useProgram();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const join = useMutation({
    mutationFn: joinProgram,
    onSuccess: () => {
      cache.removeQueries({ queryKey: ['agent'] });
      cache.setQueryData(key, { ...data, status: 'active', show_banner: false });
      navigate('/agent');
    },
  });
  if (!data) return null;
  if (data.status === 'blocked') return <p>Участие приостановлено. Обратитесь в поддержку.</p>;
  if (data.status === 'active') return <Link className={button} to="/agent">Открыть кабинет агента <ArrowRight size={18} /></Link>;
  return <div className="space-y-3">
    <button className={button} disabled={join.isPending} onClick={() => join.mutate()}>
      {join.isPending ? 'Подключаем…' : 'Стать агентом'} <ArrowRight size={18} />
    </button>
    <p className="text-sm text-slate-600">Вход по вашей текущей почте и паролю. Кабинет партнёра сохранится.</p>
    {join.isError && <p role="alert">Не удалось подключиться. Повторите попытку или обратитесь в поддержку.</p>}
  </div>;
}

export function AgentBanner() {
  const { data, key, isError } = useProgram();
  const [hidden, setHidden] = useState(false);
  const [closed, setClosed] = useState(false);
  const cache = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({ mutationFn: hideProgramBanner });
  if (closed || isError || !data?.show_banner || !data.news_id || data.status !== 'new') return null;
  const newsPath = '/dashboard/news/' + data.news_id;
  const close = async (details = false) => {
    if (save.isPending) return;
    if (hidden) {
      try {
        await save.mutateAsync();
        cache.setQueryData<ProgramState>(key, { ...data, show_banner: false });
      } catch { return; }
    }
    setClosed(true);
    if (details) navigate(newsPath);
  };
  return <Dialog.Root open onOpenChange={open => { if (!open) void close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/45 backdrop-blur-sm" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[81] max-h-[92dvh] w-[94vw] max-w-[780px] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-3xl bg-white shadow-2xl">
        <div className="relative isolate overflow-hidden bg-gradient-to-br from-white via-blue-50 to-sky-100 p-6 sm:p-10">
          <div aria-hidden="true" className="absolute right-1 top-1/2 -z-10 hidden aspect-[650/750] w-[45%] -translate-y-1/2 sm:block"
            style={{background: 'url(/materials/agent-popup.webp) 94.6% 43.15% / 222.77% auto no-repeat',
              clipPath: 'polygon(32% 0,100% 0,100% 100%,0 100%,0 50%,15% 48%,15% 0)',
              maskImage: 'radial-gradient(ellipse 62% 55% at 50% 50%, black 74%, transparent 100%)'}} />
          <button aria-label="Закрыть" disabled={save.isPending} onClick={() => close()} className="absolute right-3 top-3 rounded-full border border-slate-300 bg-white/90 p-2 text-slate-600 hover:bg-white"><X size={20}/></button>
          <div className="space-y-3 text-slate-950 sm:w-[55%]">
            <p className="pr-8 text-sm font-bold text-blue-900">Агентская программа ЮРИТЕХ®</p>
            <Dialog.Title className="text-3xl font-bold tracking-tight sm:text-4xl">Приглашайте партнёров</Dialog.Title>
            <Dialog.Description asChild>
              <div className="space-y-4 leading-snug sm:text-lg">
                <p>
                  <strong className="mb-1 block whitespace-nowrap text-5xl tracking-tight text-blue-700 sm:text-6xl">10 000 ₽</strong>
                  разово за партнёра, когда суд введёт процедуру банкротства для его первого клиента.
                </p>
                <p>
                  <strong className="mb-1 block whitespace-nowrap text-4xl tracking-tight text-blue-700 sm:text-5xl">+ 1 000 ₽</strong>
                  за каждого его клиента при введении процедуры банкротства, включая первого.
                </p>
              </div>
            </Dialog.Description>
          </div>
        </div>
        <div className="flex flex-col gap-4 border-t border-blue-100 p-5 sm:flex-row sm:items-center sm:justify-between sm:px-10">
          <label className="flex cursor-pointer items-center gap-3 text-slate-800">
            <input className="h-5 w-5 accent-blue-700" type="checkbox" checked={hidden} disabled={save.isPending} onChange={e => setHidden(e.target.checked)} />
            Больше не показывать
          </label>
          <button className={button} disabled={save.isPending} onClick={() => close(true)}>Узнать условия <ArrowRight size={20} /></button>
        </div>
        {save.isError && <p role="alert" className="px-6 pb-4 text-red-700">Не удалось сохранить выбор. Попробуйте ещё раз или снимите галочку.</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
