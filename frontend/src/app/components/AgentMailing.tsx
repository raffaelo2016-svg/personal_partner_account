import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { agentMailSummary, sendNextAgentMail } from '../api/news';
import { useAuthStore } from '../store/authStore';

export default function AgentMailing() {
  const superAdmin = useAuthStore(s => s.user?.role === 'super_admin');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const { data, refetch, isError } = useQuery({
    queryKey: ['agentMailSummary'], queryFn: agentMailSummary, enabled: superAdmin && !running,
    retry: false,
  });
  if (!superAdmin) return null;
  if (isError || !data) return isError ? <button onClick={() => refetch()}>Повторить проверку рассылки</button> : null;

  async function start() {
    if (!data || running || !window.confirm('Отправить письмо об агентской программе на ' + data.pending + ' адресов действующих партнёров?')) return;
    stop.current = false;
    setError('');
    setRunning(true);
    try {
      const initial = data.pending;
      for (let i = 0; i < initial && !stop.current; i++) {
        const result = await sendNextAgentMail();
        if (result.check > data.check) {
          setError('Проверьте отправку у почтового провайдера. Спорные письма не отправляются повторно.');
          break;
        }
        if (!result.pending) break;
        await new Promise(resolve => setTimeout(resolve, 650));
      }
    } catch {
      setError('Рассылка приостановлена. Перед продолжением обновите статистику.');
    } finally {
      setRunning(false);
      await refetch();
    }
  }
  return <section className="mt-5 space-y-3 border-t pt-4 text-sm text-slate-700">
    <strong>Письмо об агентской программе</strong>
    <p>К отправке {data.pending} · Принято почтовым сервисом {data.accepted} · Требуют проверки {data.check} · Исключено адресов {data.skipped}</p>
    {!data.configured && <p>Почтовый сервис не настроен.</p>}
    {running ? <div>Идёт отправка. Оставьте страницу открытой. <button className="underline" onClick={() => { stop.current = true; }}>Приостановить</button></div> :
      <button disabled={!data.pending || !data.configured} onClick={start} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-40">Разослать партнёрам</button>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
