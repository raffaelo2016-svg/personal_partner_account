import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { ArrowLeft, ArrowUp, ArrowUpRight, FileText, LockKeyhole, MessageCircle, Paperclip, Search, SlidersHorizontal, X } from 'lucide-react';
import api from '../api/client';
import { useAuthStore } from '../store/authStore';
import { useTimezone } from '../contexts/TimezoneContext';
import ChatStamp from '../components/ChatStamp';
import { formatDateShort } from '../utils/formatDate';
import { admin, type Entry, useAction } from '../individuals/shared';
import { Navigation } from './Navigation';

type Contact = {
  id:string; name:string; partner:string|null; partner_id:string|null; owner:string|null; owner_id:string;
  client_id:string|null; case_number:string|null; sent:string|null; staff:boolean; preview:string|null; unread:number; kind:string|null;
};
type Page = {earlier:boolean; items:Entry[]};
const base = '/admin/client-chats';
const chat = '/admin/chat/clients';
const needsReply = (c:Contact) => !!c.sent && !c.staff;
const normalize = (s:string) => s.toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
const excerpt = (c:Contact) => (c.staff?'Сотрудник: ':'')+(c.kind==='chat_file'?'📎 ':'')+(c.preview||'Начать переписку');

function useInbox(client?:string){
  const uid = useAuthStore(s=>s.user?.id);
  return useQuery({
    queryKey:['clientChats',uid,'list',client],
    queryFn:async()=> (await api.get<Contact[]>(base,{params:{client}})).data,
    enabled:!!uid, gcTime:0, retry:false, refetchInterval:client?30000:10000, refetchOnWindowFocus:true,
  });
}

function Face({contact}:{contact:Contact}){
  const initials = contact.name.split(/\s+/).slice(0,2).map(p=>p[0]).join('').toUpperCase();
  return <span className="ci-face" data-tone={contact.name.charCodeAt(0)%4}>{initials}</span>;
}

export function ClientThread({id,name}:{id:string;name:string}){
  const uid = useAuthStore(s=>s.user?.id);
  const qc = useQueryClient();
  const zone = useTimezone();
  const {run,error,busy} = useAction();
  const [text,setText] = useState('');
  const [file,setFile] = useState<File|null>(null);
  const [bottom,setBottom] = useState(true);
  const [visible,setVisible] = useState(!document.hidden);
  const nonce = useRef('');
  const scroll = useRef<HTMLDivElement>(null);
  const anchor = useRef(0);
  const endpoint = base+'/'+id;
  const record = admin+'/'+id;
  const history = useInfiniteQuery({
    queryKey:['clientChats',uid,'thread',id], gcTime:0, retry:false, enabled:!!uid,
    initialPageParam:undefined as string|undefined,
    queryFn:async({pageParam})=>(await api.get<Page>(endpoint+'/messages',{params:{before:pageParam}})).data,
    getNextPageParam:p=>p.earlier?p.items[0]?.id:undefined,
    refetchInterval:5000, refetchOnWindowFocus:true,
  });
  const items = history.data?.pages.slice().reverse().flatMap(p=>p.items) || [];
  const last = items[items.length-1]?.id;
  const first = items[0]?.id;
  const refresh = () => Promise.all([
    qc.invalidateQueries({queryKey:['clientChats',uid]}),
    qc.invalidateQueries({queryKey:['individual',uid,id]}),
    qc.invalidateQueries({queryKey:['adminUnreadCount',uid]}),
  ]);
  useEffect(()=>{
    const update=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',update);
    return ()=>document.removeEventListener('visibilitychange',update);
  },[]);
  useLayoutEffect(()=>{
    const view=scroll.current;
    if(!view) return;
    if(anchor.current){
      view.scrollTop=view.scrollHeight-anchor.current;
      anchor.current=0;
    } else if(bottom) view.scrollTop=view.scrollHeight;
  },[first,last,bottom]);
  const seen=useRef('');
  useEffect(()=>{
    if(!last || !visible || !bottom || history.isError || seen.current===last) return;
    seen.current=last;
    void api.put(endpoint+'/read/'+last).then(()=>{
      void qc.invalidateQueries({queryKey:['clientChats',uid,'list']});
      void qc.invalidateQueries({queryKey:['adminUnreadCount',uid]});
    }).catch(()=>{if(seen.current===last) seen.current='';});
  },[last,visible,bottom,history.isError,history.dataUpdatedAt,endpoint,qc,uid]);

  function send(){
    if(!file&&!text.trim())return;
    void run(async()=>{
      if(file){
        const data=new FormData();
        data.set('file',file);
        await api.post(record+'/files?chat=true',data,{headers:{'Content-Type':undefined}});
        setFile(null);
      }else{
        nonce.current ||= crypto.randomUUID();
        await api.post(record+'/actions',{action:'message',nonce:nonce.current,text:text.trim()});
        nonce.current='';
        setText('');
      }
      setBottom(true);
      await refresh();
    });
  }
  function download(entry:Entry){
    void run(async()=>{
      const {data}=await api.get(record+'/files/'+entry.id,{responseType:'blob'});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(data);
      link.download=entry.text;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
  }
  const day = (when:string)=>formatDateShort(when,zone);
  if(history.isError && !history.isFetchNextPageError) return <div className="ci-empty" role="alert">Переписка недоступна
    <button onClick={()=>history.refetch()}>Повторить</button></div>;
  return <div className="ci-thread">
    <div className="ci-feed" ref={scroll} onScroll={e=>{
      const el=e.currentTarget;
      setBottom(el.scrollHeight-el.clientHeight-el.scrollTop<45);
    }}>
      <div className="ci-notice"><LockKeyhole size={14}/>Партнёр не видит эту переписку</div>
      {history.hasNextPage && <button className="ci-older" disabled={history.isFetching} onClick={()=>{
        const el=scroll.current!;
        anchor.current=el.scrollHeight-el.scrollTop;
        void history.fetchNextPage().then(result=>{if(result.isError)anchor.current=0;});
      }}>{history.isFetchNextPageError?'Повторить загрузку':'Ранние сообщения'}</button>}
      {!items.length && <div className="ci-empty">{history.isLoading?'Загрузка…':'Напишите первое сообщение'}</div>}
      {items.map((entry,i)=><Fragment key={entry.id}>
        {(!i||day(entry.when)!==day(items[i-1].when)) && <div className="ci-date">{day(entry.when)===day(new Date().toISOString())?'Сегодня':day(entry.when)}</div>}
        <div className="ci-bubble" data-staff={entry.staff}>
          {entry.kind==='chat_file'?<button disabled={busy} onClick={()=>download(entry)}><FileText size={18}/>{entry.text}</button>:entry.text}
          <ChatStamp iso={entry.when} zone={zone}/>
        </div>
      </Fragment>)}
    </div>
    {!bottom && <button className="ci-older" onClick={()=>setBottom(true)}>К последним ↓</button>}
    {error && <div role="alert" className="ci-error">{error}</div>}
    <form className="ci-send" onSubmit={e=>{e.preventDefault();send();}}>
      <label title="PDF, JPEG, PNG до 10 МБ"><Paperclip size={20}/>
        <input type="file" aria-label="Прикрепить файл" accept=".pdf,.jpeg,.jpg,.png" disabled={busy}
          onChange={e=>{setFile(e.target.files?.[0]||null);e.target.value='';}}/></label>
      {file?<button type="button" className="ci-remove" disabled={busy} onClick={()=>setFile(null)}><span>{file.name}</span><X size={17}/></button>:
        <textarea disabled={busy} rows={1} value={text} aria-label="Сообщение" maxLength={3000}
          placeholder={'Ответить · '+name} onChange={e=>{nonce.current='';setText(e.target.value);}}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing && window.innerWidth>=768){e.preventDefault();send();}}}/>}
      <button className="ci-submit" aria-label={file?'Отправить файл':'Отправить'} disabled={busy||(!text.trim()&&!file)||history.isLoading}><ArrowUp size={20}/></button>
    </form>
  </div>;
}

export function CaseChat({client}:{client:string}){
  const list=useInbox(client);
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  const c=list.data?.find(item=>item.client_id===client);
  if(!c||list.isError)return null;
  return <>
    <button className="ci-link" onClick={()=>{setOpen(true);dialog.current?.showModal();}}>
      <MessageCircle size={16}/>Чат с клиентом{c.unread?' · '+c.unread:''}
    </button>
    <dialog className="ci-modal" ref={dialog} onClose={()=>setOpen(false)} aria-label="Чат с клиентом">
      <div className="ci-header"><b>{c.name}</b><Link to={chat+'?person='+c.id}>В чаты ↗</Link>
        <button aria-label="Закрыть" onClick={()=>dialog.current?.close()}><X size={19}/></button></div>
      {open&&<ClientThread key={c.id} id={c.id} name={c.name}/>}
    </dialog>
  </>;
}

export default function ClientChats(){
  const [params,setParams]=useSearchParams();
  const partner=params.get('partner')||'';
  const person=params.get('person')||'';
  const [query,setQuery]=useState('');
  const [owner,setOwner]=useState('');
  const [pending,setPending]=useState(false);
  const [filters,setFilters]=useState(!!partner);
  const list=useInbox();
  const tz=useTimezone();
  const contacts=list.isError?[]:list.data||[];
  const active=contacts.find(c=>c.id===person && (!partner||partner===c.partner_id));
  const search=normalize(query);
  const results=contacts.filter(c=>(!partner||c.partner_id===partner)&&(!owner||owner===c.owner_id)
    &&normalize([c.name,c.case_number,c.partner].join(' ')).includes(search));
  const unanswered=results.filter(needsReply);
  const rows=pending?unanswered:results;
  const firms=new Map(contacts.filter(c=>c.partner_id).map(c=>[c.partner_id!,c.partner!]));
  const staff=new Map(contacts.map(c=>[c.owner_id,c.owner||'Специалист ЮРИТЕХ']));
  function select(id:string,firm=partner){
    const next=new URLSearchParams();
    if(id)next.set('person',id);
    if(firm)next.set('partner',firm);
    setParams(next,{replace:!!person});
  }
  return <div className={'ci-shell -m-4 lg:-m-8 '+(person?'ci-open':'')}>
    <aside className="ci-index">
      <div className="ci-top">
        <Navigation active="clients" connected={!list.isError}/>
        <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={17}/>
          <input className="ci-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="ФИО, номер дела или партнёр"/></div>
        <div className="ci-filters">
          <button aria-pressed={!pending&&!partner&&!owner&&!query} onClick={()=>{setPending(false);setOwner('');setQuery('');setFilters(false);select('','');}}>Все</button>
          <button aria-pressed={pending} onClick={()=>setPending(!pending)}>Без ответа · {unanswered.length}</button>
          <button aria-label="Фильтры" aria-expanded={filters} aria-pressed={!!partner||!!owner||filters} onClick={()=>setFilters(!filters)}>
            <SlidersHorizontal size={15}/>{partner||owner?'Фильтр · '+(Number(!!partner)+Number(!!owner)):'Фильтры'}</button>
        </div>
        {filters&&<div className="ci-select">
          <select value={partner} aria-label="Партнёр" onChange={e=>select('',e.target.value)}>
            <option value="">Все партнёры</option>
            {partner&&!firms.has(partner)&&<option value={partner}>Выбранный партнёр</option>}
            {[...firms].map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
          <select value={owner} aria-label="Ответственный" onChange={e=>{setOwner(e.target.value);select('');}}>
            <option value="">Все ответственные</option>
            {[...staff].map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
        </div>}
      </div>
      <div className="ci-list">
        {list.isError?<div className="ci-empty" role="alert">Не удалось получить список<button onClick={()=>list.refetch()}>Повторить</button></div>:
        !rows.length && <div className="ci-empty">{list.isLoading?'Загрузка…':pending?'Нет вопросов без ответа':partner?'У партнёра нет доступных чатов':query||owner?'Ничего не найдено':'Здесь появятся клиенты с подтверждённым кабинетом'}</div>}
        {rows.map(c=><button key={c.id} className="ci-row" title={[c.name,c.case_number,c.owner].filter(Boolean).join(' · ')} aria-pressed={c.id===person} onClick={()=>select(c.id)}>
          <Face contact={c}/>
          <span className="ci-body"><b>{c.name}</b><small>{c.partner||c.case_number||'Личный кабинет'}</small><span>{excerpt(c)}</span></span>
          <span className="ci-end">{c.sent&&<ChatStamp iso={c.sent} zone={tz} compact/>}{!!c.unread&&<span className="ci-counter">{c.unread}</span>}</span>
        </button>)}
      </div>
    </aside>
    <section className="ci-detail">
      <button className="ci-back" onClick={()=>select('')}><ArrowLeft size={18}/>К списку чатов</button>
      {active?<><div className="ci-header">
        <Face contact={active}/><div className="ci-body"><b>{active.name}<span className="ci-client-label">Клиент</span></b>
        <small>{[active.partner,active.case_number].filter(Boolean).join(' · ')||'Клиент'}</small></div>
        <Link to={active.client_id?'/admin/clients/'+active.client_id:admin+'/'+active.id}>
          {active.client_id?'Карточка дела':'Карточка'}<ArrowUpRight size={15}/></Link>
      </div><ClientThread key={active.id} id={active.id} name={active.name}/></>:
      <div className="ci-empty"><MessageCircle size={36}/>{person?list.isLoading?'Загрузка…':'Чат недоступен':'Выберите клиента, чтобы открыть переписку'}</div>}
    </section>
  </div>;
}
