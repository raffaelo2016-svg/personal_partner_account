import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, CheckCircle2, FolderOpen, MapPin, Scale, X } from 'lucide-react';
import { Link } from 'react-router';
import apiClient from '../api/client';
import { useAuthStore } from '../store/authStore';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, DialogClose } from './ui/dialog';
import night from '../../assets/winter-night.webp';
import day from '../../assets/winter-day.webp';
import './PartnerYear.css';

export interface YearData {
  user_id: string;
  name: string | null;
  company?: string | null;
  today: string;
  has_history: boolean;
  transfers: number;
  regions: number | null;
  first_month: number | null;
  peak_month: number | null;
  peak_count: number | null;
  started: number;
  finished: number;
}

const month = ['', 'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле',
  'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const clients = ['клиента', 'клиентов', 'клиентов'];
function form(n: number, words: string[]) {
  if (n % 100 >= 11 && n % 100 <= 14) return words[2];
  return words[n % 10 === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 ? 1 : 2];
}

function highlights(d: YearData) {
  const items: { value: number; label: string; icon: typeof MapPin }[] = [];
  if (d.transfers) items.push({value: d.transfers, label: form(d.transfers, clients) + ' вы передали нам', icon: FolderOpen});
  if (d.regions && d.regions > 1) items.push({value: d.regions, label: form(d.regions, ['регион', 'региона', 'регионов']) + ' России', icon: MapPin});
  if (d.finished) items.push({value: d.finished, label: form(d.finished, ['процедура завершена', 'процедуры завершены', 'процедур завершено']), icon: CheckCircle2});
  if (d.started) items.push({value: d.started, label: form(d.started, ['процедура введена', 'процедуры введены', 'процедур введено']), icon: Scale});
  if (d.peak_month && d.peak_count) items.push({value: d.peak_count, label: form(d.peak_count, clients) + ' вы передали в ' + month[d.peak_month], icon: CalendarDays});
  return items.slice(0, 3);
}

function story(d: YearData) {
  if (d.first_month && d.transfers === 1) {
    return 'В этом году мы начали работу над первым совместным делом. Спасибо, что доверили нам своего клиента!';
  }
  const first = d.first_month ? 'В ' + month[d.first_month] + ' вы передали нам первого клиента. ' : '';
  if (d.peak_month && d.peak_count) {
    return first + 'Больше всего клиентов вы передали нам в ' + month[d.peak_month] + ' — ' + d.peak_count + '.';
  }
  return first + 'Мы ценим ваше доверие и рады вместе с вами помогать людям начать жизнь без долгов.';
}

function Globe({light = false}: {light?: boolean}) {
  return <div aria-hidden="true" className="py26-art">
    <img src={light ? day : night} alt="" />
    <span className="py26-flakes" />
    <span className="py26-gold" />
  </div>;
}

function Count({value}: {value: number}) {
  const [count, setCount] = useState(value);
  useEffect(() => {
    if (value < 2 || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(step);
    function step(now: number) {
      const t = Math.min(1, Math.max(0, now - start) / 650);
      setCount(Math.max(1, Math.round(value * (1 - (1 - t) ** 3))));
      if (t < 1) frame = requestAnimationFrame(step);
    }
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <strong><span aria-hidden="true">{count}</span><span className="sr-only">{value}</span></strong>;
}

export function YearCard({data: d, news = false}: { data: YearData; news?: boolean }) {
  const storageKey = 'partner-year-2026:hidden:' + d.user_id;
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(storageKey) === '1'; } catch { return false; }
  });
  const items = highlights(d);
  const review = items.length > 0;
  const before = d.today < '2027-01-01';
  if (d.today < '2026-12-30' || d.today >= '2027-02-01' ||
      (news ? !review : hidden || d.today >= '2027-01-16')) return null;
  const holiday = before ? 'С наступающим 2027 годом!' : 'С Новым 2027 годом!';
  const thanks = review ? 'спасибо за доверие!' : 'спасибо, что вы с нами!';
  const title = d.company
    ? <>Команда {d.company}, <br />{thanks}</>
    : (d.name ?? 'Дорогие партнёры') + ', ' + thanks;
  const wishes = d.company ? 'Желаем вам счастливого Нового года!' : 'Желаем вам и вашей команде счастливого Нового года!';
  const message = review
    ? (d.transfers ? 'В 2026 году вы передали нам ' + d.transfers + ' ' + form(d.transfers, clients) + '.' : 'Спасибо, что доверяете нам сопровождение ваших клиентов.')
    : (d.has_history ? 'Мы ценим наше сотрудничество и будем рады продолжить совместную работу в 2027 году.'
      : 'Пусть новый год принесёт вам интересные проекты и надёжных партнёров. Будем рады в 2027 году вместе с вами взяться за первое дело!');

  return <Dialog>
    {news ? <DialogTrigger className="py26-news">Ваши итоги 2026 года <ArrowRight size={18} /></DialogTrigger> :
      <section aria-label="Новогоднее поздравление" className="py26-wrap">
        <div className={'py26-banner' + (review ? '' : ' py26-light')}>
          <Globe light={!review} />
          <div className="py26-copy">
            <div className="py26-tag">{holiday}</div>
            <h2>{title}</h2>
            <p>{message} {review && <>{d.company && <br />}{wishes}</>}</p>
            {review ? <DialogTrigger className="py26-cta">Посмотреть итоги <ArrowRight size={18}/></DialogTrigger> :
              <Link className="py26-cta" to="/dashboard/chat">Написать в чат <ArrowRight size={18}/></Link>}
          </div>
          <button type="button" className="py26-hide" aria-label="Скрыть поздравление" onClick={() => {
            setHidden(true);
            try { localStorage.setItem(storageKey, '1'); } catch { /* Скрыто до ухода со страницы */ }
          }}><X size={19}/></button>
        </div>
      </section>}
    {review && <DialogContent className="py26-modal">
      <div className="py26-head"><Globe />
        <div className="py26-tag">ЮРИТЕХ® &nbsp; / &nbsp; Итоги 2026 года</div>
        <DialogTitle>{title}</DialogTitle>
      </div>
      <div className="py26-body">
        <div className="py26-items">
          {items.map(({value,label,icon:Icon}) => <div key={label}>
            <Icon aria-hidden="true" /><Count value={value}/>{label}
          </div>)}
        </div>
        <DialogDescription className="py26-story">{story(d)}</DialogDescription>
        <p>Желаем вам{!d.company && ' и вашей команде'} удачи в новом году и больше времени для близких!</p>
        {before && <small>Предварительные итоги на {d.today.slice(-2)} декабря 2026 года</small>}
        <footer><b>Команда ЮРИТЕХ®</b><DialogClose className="py26-cta">Вернуться в кабинет</DialogClose></footer>
      </div>
    </DialogContent>}
  </Dialog>;
}

export default function PartnerYear({news = false}: {news?: boolean}) {
  const user = useAuthStore(s => s.user);
  const {data, isError} = useQuery({
    queryKey: ['partner-year-2026', user?.id],
    queryFn: async () => (await apiClient.get<YearData | null>('/dashboard/year-2026')).data,
    enabled: user?.role === 'partner',
    refetchInterval: query => query.state.data ? 60_000 : false,
    gcTime: 0,
    retry: 1,
  });
  if (isError || !data || user?.role !== 'partner' || user.id !== data.user_id) return null;
  return <YearCard key={user.id} data={data} news={news} />;
}
