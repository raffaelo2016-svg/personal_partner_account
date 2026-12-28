import { Navigation } from '../inbox/Navigation'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Link,useNavigate,useSearchParams} from 'react-router'
import {ArrowLeft,Bell,BellOff,Ellipsis,FolderOpen,Forward,MessageCircle,Pin,Plus,Search,Star} from 'lucide-react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'
import api from '../api/client'
import {type Directory,type Room,type Post,chats,linkTo,create,get,put,error,lookup,normal,useOnline} from './core'
import {Modal,Face,SearchBox,Status} from './ui'

import ChatStamp from '../components/ChatStamp'
import {formatDateShort as day} from '../utils/formatDate'

import {type Action,Message,copyText} from './Message'
import {type Draft,Writer,empty} from './Writer'
import {Finder,Panel,GroupIcon,title} from './Panels'
import {image} from './Files'
export type {Draft} from './Writer'

type Positions=Map<string,{top:number;seq:number}>
const now=()=>day(new Date().toISOString())
type Props={d:Directory;reload:()=>void}
export function Composer({d,reload,close,seed}:Props&{close:()=>void;seed:{ids:string[];name:string}}){
  const nav=useNavigate()
  const [group,setGroup]=useState(!!seed.name)
  const [title,setTitle]=useState(seed.name)
  const [selected,set]=useState(seed.ids.filter(id=>id!==d.me))
  const [q,search]=useState('')
  const [busy,setBusy]=useState(false)
  const {matches}=lookup(d)
  async function start(ids:string[]){
    setBusy(true)
    try{const id=await create(ids,group?title.trim():undefined);reload();close();nav(linkTo(id))}
    catch(e){error(e)}finally{setBusy(false)}
  }
  return <Modal title="Новый чат" close={close}>
    <div className="tm-tabs"><button aria-pressed={!group} onClick={()=>setGroup(false)}>Личный</button>
      <button aria-pressed={group} onClick={()=>setGroup(true)}>Группа</button></div>
    {group&&<><input maxLength={80} placeholder="Название группы" value={title} onChange={e=>setTitle(e.target.value)}/>
      <p>Участники с вами · {1+selected.length} из 50</p></>}
    <SearchBox value={q} onChange={search}/>
    <div className="tm-options">
      {d.people.filter(p=>p.active&&p.id!==d.me&&matches(p,q)).map(p=><button key={p.id} disabled={busy}
        className="tm-person tm-line" aria-pressed={group&&selected.includes(p.id)}
        onClick={()=>!group?start([p.id]):set(selected.includes(p.id)?selected.filter(id=>id!==p.id):[...selected,p.id])}>
        <Face p={p}/><span><b>{p.name}</b><small>{p.position}</small></span>{group&&selected.includes(p.id)&&'✓'}
      </button>)}
    </div>
    {group&&<button className="tm-primary" disabled={busy||selected.length<2||selected.length>49||title.trim().length<2}
      onClick={()=>start(selected)}>Создать группу</button>}
  </Modal>
}

function Dialogue({d,r,reload,drafts,jump,rooms,positions,refreshList}:Props&{r:Room;rooms:Room[];positions:Positions;refreshList:()=>void;drafts:Map<string,Draft>;jump:number}){
  const qc=useQueryClient()
  const {person}=lookup(d)
  const peer=person(r.users.find(id=>id!==d.me)||null)
  const [settings,show]=useState(false)
  const [busy,setBusy]=useState(false)
  const [saved]=useState(()=>positions.get(r.period))
  const restored=useRef(false)
  const [draft,setDraft]=useState(()=>drafts.get(r.period)||empty())
  const [writing,setWriter]=useState('')
  const [older,setOlder]=useState<Post[]>([])
  const [first]=useState(r.first)
  const [target,setTarget]=useState(jump||first||0)
  const [marker]=useState(jump||first||0)
  const feed=useRef<HTMLDivElement>(null)
  const prev=useRef(0)
  const initial=useRef(true)
  const keepBottom=useRef(true)
  const online=useOnline()
  const path='/rooms/'+r.id
  const query=useQuery({queryKey:['team',d.me,'posts',r.period,target],
    queryFn:()=>get<Post[]>(path+'/messages'+(target?'?around='+target:'')),
    staleTime:0,refetchOnWindowFocus:true,refetchInterval:12000,retry:false,gcTime:0})
  const latest=query.data||[]
  // Refresh older visible pages too, including edits and deletions by another member.
  const olderStart=older[0]?.seq
  const olderEnd=older[older.length-1]?.seq
  useEffect(()=>{
    if(!olderStart||!query.dataUpdatedAt)return
    let cancelled=false
    async function syncPages(){
      const updates=new Map<string,Post>()
      for(let end=olderEnd;end>=olderStart&&!cancelled;end-=50){
        const batch=await get<Post[]>(path+'/messages?before='+(end+1))
        batch.forEach(p=>updates.set(p.id,p))
      }
      if(!cancelled)setOlder(current=>current.map(p=>updates.get(p.id)||p))
    }
    void syncPages().catch(()=>{})
    return ()=>{cancelled=true}
  },[query.dataUpdatedAt,olderStart,path])
  const history=[...older.filter(p=>!latest.length||p.seq<latest[0].seq),...latest]
  const snapshot=useRef<Post[]>([])
  useLayoutEffect(()=>{
    const previous=snapshot.current
    if(!latest.length)return
    // A sliding 50-message window must not drop the seam with earlier pages.
    if(previous.length&&previous[0].seq<latest[0].seq){
      const tail=previous[previous.length-1].seq
      if(tail+1<latest[0].seq)setOlder([])
      else setOlder(old=>old.length ? [...old.filter(m=>m.seq<previous[0].seq),...previous.filter(m=>m.seq<latest[0].seq)] : old)
    }
    snapshot.current=latest
  },[query.data])
  const last=history[history.length-1]?.seq||0
  const start=history[0]?.seq||0
  useEffect(()=>{
    if(target&&last&&last>=r.seq&&!jump){
      qc.setQueryData(['team',d.me,'posts',r.period,0],latest)
      setTarget(0)
    }
  },[target,last,r.seq,jump])
  function update(next:Draft){
    const value={...next,request:crypto.randomUUID()}
    drafts.set(r.period,value);setDraft(value);refreshList()
  }
  useEffect(()=>{
    let timer=0
    const handler=(e:Event)=>{
      const {room,user}=(e as CustomEvent).detail
      if(room===r.id&&r.users.includes(user)){
        setWriter(user);clearTimeout(timer);timer=window.setTimeout(()=>setWriter(''),3200)
      }
    }
    window.addEventListener('teamtyping',handler)
    return ()=>{clearTimeout(timer);window.removeEventListener('teamtyping',handler)}
  },[r.id,r.users.join()])
  useEffect(()=>setWriter(''),[last])
  useLayoutEffect(()=>{
    const el=feed.current
    if(!el||!last)return
    if(prev.current){el.scrollTop=el.scrollHeight-prev.current;prev.current=0}
    else if(initial.current&&marker){
      el.querySelector('[data-seq="'+marker+'"]')?.scrollIntoView?.({block:'center'})
    }else if(initial.current||keepBottom.current)el.scrollTop=el.scrollHeight
    keepBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<50
    initial.current=false
  },[last,start,marker])
  useEffect(()=>{
    if(!last||last<=r.seen||query.isError||!online)return
    const el=feed.current
    if(!el)return
    let active=true, pending=false, done=false, timer=0
    const mark=()=>{
      if(!active||done||pending||document.querySelector('dialog[open]')||document.visibilityState!=='visible'||!document.hasFocus())return
      if(el.scrollHeight-el.clientHeight-el.scrollTop>32)return
      pending=true
      put(path+'/read?seq='+last).then(()=>{
        done=true
        return qc.invalidateQueries({queryKey:['team',d.me,'rooms']})
      }).catch(()=>{
        if(active)timer=window.setTimeout(mark,4000)
      }).finally(()=>{pending=false})
    }
    const resume=()=>{window.cancelAnimationFrame(frame);frame=window.requestAnimationFrame(mark)}
    let frame=window.requestAnimationFrame(mark)
    const events=['focus','focusin','pageshow','pointerup','keydown']
    events.forEach(name=>window.addEventListener(name,resume))
    el.addEventListener('scroll',resume)
    document.addEventListener('visibilitychange',resume)
    return ()=>{
      active=false
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      events.forEach(name=>window.removeEventListener(name,resume))
      el.removeEventListener('scroll',resume)
      document.removeEventListener('visibilitychange',resume)
    }
  },[last,r.seen,query.isError,online,path,d.me,qc])
  async function earlier(){
    if(loading.current)return
    loading.current=true
    try{
      const posts=await get<Post[]>(path+'/messages?before='+start)
      if(!posts.length){toast.info('Начало доступной истории');return}
      prev.current=(feed.current?.scrollHeight||0)-(feed.current?.scrollTop||0)
      setOlder(old=>[...posts,...old.filter(m=>m.seq>=start)])
    }catch(e){error(e)}
    finally{loading.current=false}
  }
  function toEnd(){
    positions.delete(r.period);atEnd(true)
    snapshot.current=[];setOlder([]);setTarget(0);keepBottom.current=true;initial.current=false
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
  }
  const writable=!!(r.group||peer?.active)
  const [chooser,choose]=useState<string>()
  const [selected,pick]=useState<string[]>([])
  const [editing,edit]=useState<Post>()
  const [text,setText]=useState('')
  const [forward,share]=useState<Post[]>([])
  const request=useRef('')
  const [bottom,atEnd]=useState(true)
  useEffect(()=>{atEnd(keepBottom.current)},[last,start])
  const [drag,dragging]=useState(false)
  const attach=useRef<(files:File[])=>void>(()=>{})
  const nav=useNavigate()
  const photos=history.flatMap(m=>m.files.filter(image))
  const chosen=history.filter(m=>selected.includes(m.id)&&!m.deleted)
  const loading=useRef(false)
  const act:Action=async(posts,action,value,target)=>{
    try{
      await api.post('/team'+path+'/actions',{ids:posts.map(p=>p.id),action,value,target,
        request_id:action==='forward'?request.current:undefined})
      if(action==='forward'){share([]);toast.success('Переслано')}
      pick([]);reload()
      return true
    }catch(e){error(e);return false}
  }
  function beginForward(posts:Post[]){request.current=crypto.randomUUID();share(posts)}
  function go(seq:number){
    nav(linkTo(r.id)+'&seq='+seq)
    feed.current?.querySelector('[data-seq="'+seq+'"]')?.scrollIntoView?.({block:'center'})
  }
  function reply(m:Post){
    if(busy)return
    update({...draft,reply:{id:m.id,seq:m.seq,author:m.author,body:m.body.slice(0,240),names:m.files.map(f=>f.name)}})
    feed.current?.parentElement?.querySelector('textarea')?.focus({preventScroll:true})
  }
  function select(m:Post){
    if(selected.length>=50&&!selected.includes(m.id)){toast.info('До 50 сообщений');return}
    pick(selected.includes(m.id)?selected.filter(x=>x!==m.id):[...selected,m.id])
  }
  function find(kind:string){show(false);choose(kind)}
  useLayoutEffect(()=>{
    const el=feed.current
    if(!el||typeof ResizeObserver==='undefined')return
    const observer=new ResizeObserver(()=>{
      if(keepBottom.current&&!initial.current&&!marker)el.scrollTop=el.scrollHeight
    })
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(r.prefs?.unread)api.patch('/team'+path,{action:'clear'}).then(reload).catch(error)
  },[r.id])
  useEffect(()=>{
    const el=feed.current
    if(el&&saved&& !jump&&last&&saved.seq===last&&!restored.current){
      el.scrollTop=saved.top;restored.current=true
    }
  },[last])
  return <section className="tm-dialog"
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();if(writable&&!busy)dragging(true)}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))dragging(false)}}
    onDrop={e=>{e.preventDefault();dragging(false);if(writable&&!busy)attach.current(Array.from(e.dataTransfer.files))}}>
    {drag&&<div className="tm-drop">Отпустите файлы здесь · до 10 по 50 МБ</div>}
    <div className="tm-line tm-header">
      <Link className="tm-icon tm-mobile" to={chats} replace aria-label="Назад"><ArrowLeft/></Link>
      <button className="tm-person tm-line" onClick={()=>show(true)}>
        {!r.group&&peer?<><Face p={peer}/><span><b>{peer.name}</b><Status p={peer}/></span></>:
          <><GroupIcon r={r}/><span><b>{r.title}</b><small>Участники · {r.users.length}</small></span></>}
      </button>
      <button className="tm-icon" aria-label="Поиск в чате" title="Поиск в чате" onClick={()=>find('')}><Search size={19}/></button>
      <button className="tm-icon" aria-label="Документы чата" title="Документы чата" onClick={()=>find('docs')}><FolderOpen size={19}/></button>
      <button className="tm-icon" aria-label="Настройки чата" onClick={()=>show(true)}><Ellipsis size={22}/></button>
    </div>
    {r.review&&<button className="tm-soft" onClick={()=>show(true)}>У сотрудника изменился отдел. Проверить состав</button>}
    {chosen.length>0&&<div className="tm-filters tm-selected-bar">
      <button onClick={()=>pick([])}>✕ {chosen.length}</button>
      <button onClick={()=>void copyText(chosen)}>Копировать</button>
      {writable&&<button onClick={()=>beginForward(chosen)}>Переслать</button>}
      <button onClick={()=>confirm('Скрыть выбранные сообщения у вас?')&&act(chosen,'hide')}>Удалить у меня</button>
      {writable&&chosen.every(m=>m.author===d.me)&&<button onClick={()=>confirm('Удалить выбранные сообщения у всех?')&&act(chosen,'delete')}>У всех</button>}
    </div>}
    <div ref={feed} className="tm-feed" onScroll={e=>{
      const el=e.currentTarget
      keepBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<50
      atEnd(keepBottom.current)
      if(!jump&&last)positions.set(r.period,{seq:last,top:el.scrollTop})
      if(el.scrollTop<45&&start>(r.start||1)&&!loading.current&&!initial.current)void earlier()
    }}>
      {query.isError?<div className="tm-empty">Сообщение недоступно<button className="tm-soft" onClick={()=>{toEnd();query.refetch()}}>Открыть диалог</button></div>:
      query.isLoading?<div className="tm-empty">Загружаем переписку…</div>:<>
        {start>(r.start||1)&&<button className="tm-soft" onClick={earlier}>Загрузить ещё</button>}
        {!history.length&&<div className="tm-empty">Напишите первое сообщение</div>}
        {history.map((m,i)=>m.hidden?null:<div key={m.id} data-seq={m.seq}>
          {(!i||day(history[i-1].sent)!==day(m.sent))&&<div className="tm-date">{day(m.sent)===now()?'Сегодня':day(m.sent)}</div>}
          {m.seq===first&&<div className="tm-unread">Новые сообщения</div>}
          {m.system?<div className="tm-date">{m.body} · <ChatStamp iso={m.sent}/></div>:
            <Message m={m} r={r} d={d} photos={photos} writable={writable&&!busy} act={act}
              reply={reply} go={go} select={select} edit={p=>{edit(p);setText(p.body)}} forward={beginForward}
              selected={selected.includes(m.id)} selecting={!!chosen.length} highlight={jump===m.seq}/>}
        </div>)}
      </>}
    </div>
    {!query.isError&&(!bottom||target>0&&last<r.seq)&&<div className="tm-jump">
      {last>0&&r.seq-last>50&&<button className="tm-soft" onClick={()=>{
        setOlder(history);setTarget(last+25);keepBottom.current=false
      }}>Ещё 50 ↓</button>}
      <button className="tm-soft" onClick={toEnd}>К последним ↓</button>
    </div>}
    {writing&&<small className="tm-writing">{person(writing)?.name} печатает…</small>}
    {!writable?<div className="tm-date">Сотрудник в архиве. Доступно только чтение.</div>:
      <Writer d={d} r={r} busy={busy} setBusy={setBusy} online={online} draft={draft} update={update}
        go={go} register={fn=>{attach.current=fn}} sent={()=>{
          if(drafts.get(r.period)?.request===draft.request)update(empty())
          toEnd();reload()
        }}/>}
    {settings&&<Panel d={d} r={r} reload={reload} close={()=>show(false)} find={find}/>}
    {chooser!==undefined&&<Finder d={d} r={r} rooms={rooms} initial={chooser} close={()=>choose(undefined)}/>}
    {editing&&<Modal title="Изменить сообщение" close={()=>edit(undefined)}>
      <textarea autoFocus rows={4} value={text} maxLength={4000} onChange={e=>setText(e.target.value)}/>
      <button className="tm-primary" disabled={!text.trim()} onClick={async()=>{if(await act([editing],'edit',text))edit(undefined)}}>Сохранить</button>
    </Modal>}
    {!!forward.length&&<Modal title={'Переслать · '+forward.length} close={()=>share([])}>
      {rooms.filter(x=>x.id!==r.id).map(x=><button className="tm-person tm-line" key={x.id}
        onClick={()=>act(forward,'forward',undefined,x.id)}><Forward size={15}/>{title(d,x)}</button>)}
      <h3>Другие сотрудники</h3>
      {d.people.filter(p=>p.active&&p.id!==d.me&&!rooms.some(x=>!x.group&&x.users.includes(p.id))).map(p=>
        <button className="tm-person tm-line" key={p.id} onClick={async()=>{
          try{const id=await create([p.id]);await act(forward,'forward',undefined,id)}catch(e){error(e)}
        }}><Face p={p}/>{p.name}</button>)}
    </Modal>}
  </section>
}

type ChatViewProps = {
  d?: Directory
  rooms?: Room[]
  reload: () => void
  drafts: Map<string,Draft>
  compose: () => void
  preferences: () => void
  failed?: boolean
  online?: boolean
}

export function ChatView({d,rooms,reload,drafts,compose,preferences,failed,online=true}:ChatViewProps){
  const [params]=useSearchParams()
  const id=params.get('room'),jump=Number(params.get('seq'))
  const [q,search]=useState('')
  const [filter,filterBy]=useState('Все')
  const [searching,open]=useState(false)
  const [positions]=useState<Positions>(()=>new Map())
  const [,refresh]=useState(0)
  const room=rooms?.find(r=>id===r.id)
  const pending=failed||!d||!rooms
  const status=failed
    ? <div className="tm-empty" role="alert">Не удалось загрузить команду.
        <button className="tm-soft" onClick={reload}>Повторить</button>
      </div>
    : <div className="tm-empty" role="status">Загружаем команду…</div>
  return <div className={'ci-shell'+(id?' ci-open':'')}>
    <aside className="ci-index">
      <div className="ci-top">
        <Navigation active="team" connected={!failed} actions={
          <button type="button" className="tm-bell" aria-label="Уведомления и статус" title="Уведомления и статус"
            disabled={pending} onClick={preferences}><Bell size={18}/></button>
        }/>
        <div className="tm-line">
          <div className="relative flex-1">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
            <input className="ci-search" type="search" value={q} onChange={e=>search(e.target.value)}
              aria-label="Чат или участник" placeholder="Чат или участник"/>
          </div>
          <button className="tm-icon" aria-label="Поиск по всем чатам команды" title="Поиск по всем сообщениям" disabled={pending} onClick={()=>open(true)}><Search size={18}/></button>
          <button type="button" className="tm-primary tm-compose" aria-label="Новый чат" title="Новый чат"
            disabled={pending} onClick={compose}><Plus size={21}/></button>
        </div>
        <div className="tm-filters tm-inbox-filter">{['Все','Непрочитанные','Группы','Избранное'].map(k=>
          <button key={k} aria-pressed={filter===k} onClick={()=>filterBy(k)}>{k}</button>)}</div>
        {searching&&d&&rooms&&<Finder d={d} rooms={rooms} close={()=>open(false)}/>}
      </div>
      <div className="ci-list">
        {pending?status:<RoomList drafts={drafts} filter={filter} d={d} rooms={rooms} q={q} id={id} compose={compose}/>}
      </div>
    </aside>
    <div className="ci-detail">
      {!online&&<div role="status" className="tm-offline">Нет сети. Черновик сохранён до закрытия страницы.</div>}
      {!id?<div className="tm-welcome">
        <span aria-hidden="true"><MessageCircle size={31}/></span>
        <h2>Команда ЮРИТЕХ</h2>
        <p>Внутренняя переписка сотрудников</p>
        <button type="button" className="tm-primary" onClick={compose} disabled={pending}>
          <Plus size={18}/>Создать диалог
        </button>
      </div>:pending?status:room?
        <Dialogue refreshList={()=>refresh(i=>i+1)} positions={positions} rooms={rooms} key={room.period+':'+jump} r={room} d={d} reload={reload} drafts={drafts} jump={jump}/>:
        <div className="tm-empty">Чат недоступен<Link className="tm-soft" to={chats}>Назад к чатам</Link></div>}
    </div>
  </div>
}

function RoomList({d,rooms,q,id,compose,filter,drafts}:{filter:string;drafts:Map<string,Draft>;d:Directory;rooms:Room[];q:string;id:string|null;compose:()=>void}){
  const {person}=lookup(d)
  const visible=rooms.filter(r=>filter==='Непрочитанные'?r.unread:filter==='Группы'?r.group:filter==='Избранное'?r.prefs?.star:true)
    .sort((a,b)=>Number(!!b.prefs?.pin)-Number(!!a.prefs?.pin)).filter(r=>normal([r.title,...r.users.map(person).map(p=>p?.name)].join(' ')).includes(normal(q)))
  if(!visible.length)return <div className="tm-empty">{q?'Чаты не найдены':'Пока нет переписки'}
    <button className="tm-soft" onClick={compose}>Начать диалог</button>
  </div>
  return visible.map(r=>{
    const peer=person(r.users.find(i=>i!==d.me)||null)
    const draft=drafts.get(r.period)
    const preview=draft&&id!==r.id&&(draft.text||draft.files[0]?.name||draft.reply?.body)
    return <Link onClick={()=>{if(r.id===id)document.querySelector<HTMLTextAreaElement>('.tm-send textarea')?.focus()}} key={r.id} className="tm-line tm-room" to={linkTo(r.id)} data-selected={id===r.id}>
      {!r.group&&peer?<Face p={peer}/>:<GroupIcon r={r}/>}
      <span><b>{r.title||peer?.name||'Диалог'}</b><small>{preview?<><strong>Черновик · </strong>{preview}</>:r.preview}</small></span>
      <span><small>{r.seq>0&&<ChatStamp iso={r.updated} compact/>}</small>
        {r.prefs?.pin&&<Pin size={13}/>}{r.prefs?.star&&<Star size={13}/>} {!!r.unread&&<em>{r.unread}</em>}{r.muted&&<BellOff size={14}/>}</span>
    </Link>
  })
}
