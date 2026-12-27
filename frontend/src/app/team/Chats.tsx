import { Navigation } from '../inbox/Navigation'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Link,useNavigate,useSearchParams} from 'react-router'
import {ArrowLeft,Bell,BellOff,Camera,Ellipsis,FileText,MessageCircle,Paperclip,Plus,Search,Send,Users,X} from 'lucide-react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'
import api from '../api/client'
import {type Directory,type Room,type Post,type FileInfo,home,chats,linkTo,create,get,put,upload,error,lookup,normal,typing,useOnline} from './core'
import {Modal,Face,SearchBox,useBlob,Status} from './ui'

import ChatStamp from '../components/ChatStamp'
import {formatDateShort as day} from '../utils/formatDate'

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

function Settings({d,r,reload,close}:Props&{r:Room;close:()=>void}){
  const nav=useNavigate()
  const [title,setTitle]=useState(r.title||'')
  const [q,search]=useState('')
  const {matches,person}=lookup(d)
  const owner=d.me===r.owner
  async function change(action:string,user?:string){
    if(['remove','transfer','leave'].includes(action)&&!window.confirm('Подтвердите изменение состава или владельца группы'))return
    try{
      await api.patch('/team/rooms/'+r.id,{action,user,title})
      if(action==='leave'){close();nav(chats,{replace:true})}
      reload()
    }catch(e){error(e)}
  }
  return <Modal title={r.group?'Настройки группы':'Настройки диалога'} close={close}>
    <button className="tm-soft" onClick={()=>change(r.muted?'unmute':'mute')}>{r.muted?'Включить уведомления':'Заглушить этот чат'}</button>
    {r.group&&<>
      {owner&&<div className="tm-line"><input aria-label="Название" maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/>
        <button className="tm-soft" onClick={()=>change('rename')}>Сохранить</button></div>}
      {owner&&r.review&&<button className="tm-soft" onClick={()=>change('reviewed')}>Состав проверен</button>}
      <h3>Участники · {r.users.length}</h3>
      {r.users.map(id=><div key={id} className="tm-line tm-member">
        <span>{person(id)?.name}{r.owner===id?' · владелец':''}</span>
        {owner&&id!==d.me&&<><button onClick={()=>change('transfer',id)}>Передать права</button>
          <button className="tm-icon" aria-label="Исключить" onClick={()=>change('remove',id)}><X size={16}/></button></>}
      </div>)}
      {owner&&<>
        <SearchBox value={q} onChange={search} placeholder="Добавить коллегу"/>
        {q&&d.people.filter(p=>p.active&&!r.users.includes(p.id)&&matches(p,q)).map(p=>
          <button className="tm-soft" key={p.id} onClick={()=>change('add',p.id)}>Добавить · {p.name}</button>)}
      </>}
      <button className="tm-soft" onClick={()=>change('leave')}>Выйти из группы</button>
    </>}
  </Modal>
}

function Attachment({f}:{f:FileInfo}){
  const path='/files/'+f.id
  const img=useBlob(path,f.mime.startsWith('image/'))
  async function download(){
    try{
      const res=await api.get('/team'+path,{responseType:'blob'})
      const a=document.createElement('a')
      a.href=URL.createObjectURL(res.data);a.download=f.name;a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    }catch(e){error(e)}
  }
  return <button className="tm-file" onClick={download}>{img?<img alt="" src={img}/>:<FileText size={18}/>}
    {f.name} · {Math.ceil(f.size/1024)} КБ</button>
}

export type Draft={text:string;files:File[];request:string}
const empty=():Draft=>({text:'',files:[],request:crypto.randomUUID()})
function Dialogue({d,r,reload,drafts,jump}:Props&{r:Room;drafts:Map<string,Draft>;jump:number}){
  const qc=useQueryClient()
  const {person}=lookup(d)
  const peer=person(r.users.find(id=>id!==d.me)||null)
  const [settings,show]=useState(false)
  const [busy,setBusy]=useState(false)
  const [failed,fail]=useState(false)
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
  function update(next:Draft){
    const value={...next,request:crypto.randomUUID()}
    drafts.set(r.period,value);setDraft(value);fail(false)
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
      el.querySelector('[data-seq="'+marker+'"]')?.scrollIntoView({block:'center'})
    }else if(initial.current||keepBottom.current)el.scrollTop=el.scrollHeight
    initial.current=false
  },[last,start,marker])
  useEffect(()=>{
    if(!last||last<=r.seen||query.isError||!online)return
    const el=feed.current
    if(!el)return
    let active=true, pending=false, done=false, timer=0
    const mark=()=>{
      if(!active||done||pending||document.visibilityState!=='visible'||!document.hasFocus())return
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
    try{
      const posts=await get<Post[]>(path+'/messages?before='+start)
      if(!posts.length){toast.info('Начало доступной истории');return}
      prev.current=feed.current?.scrollHeight||0
      setOlder(old=>[...posts,...old.filter(m=>m.seq>=start)])
    }catch(e){error(e)}
  }
  function toEnd(){
    snapshot.current=[];setOlder([]);setTarget(0);keepBottom.current=true;initial.current=false
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
  }
  async function send(){
    if(!online||busy||(!draft.text.trim()&&!draft.files.length))return
    const payload=new FormData()
    payload.append('text',draft.text);payload.append('request_id',draft.request)
    draft.files.forEach(f=>payload.append('files',f))
    setBusy(true)
    try{
      await api.post('/team'+path+'/messages',payload,upload)
      update(empty());toEnd();reload()
    }catch(e){fail(true);error(e)}finally{setBusy(false)}
  }
  function attach(list:FileList|null){
    const files=[...draft.files,...Array.from(list||[])]
    if(files.length>5||files.some(f=>f.size>10485760)){toast.error('До пяти файлов по 10 МБ');return}
    update({...draft,files})
  }
  return <section className="tm-dialog">
    <div className="tm-line tm-header">
      <Link className="tm-icon tm-mobile" to={chats} replace aria-label="Назад"><ArrowLeft/></Link>
      {!r.group&&peer?<Link className="tm-line" to={home+'?person='+peer.id}><Face p={peer}/><span><b>{peer.name}</b><Status p={peer}/></span></Link>:
        <button className="tm-person" onClick={()=>show(true)}><b>{r.title}</b><small>Участники · {r.users.length}</small></button>}
      <button className="tm-icon" aria-label="Настройки чата" onClick={()=>show(true)}><Ellipsis size={22} aria-hidden/></button>
    </div>
    {r.review&&<button className="tm-soft" onClick={()=>show(true)}>У сотрудника изменился отдел. Проверить состав</button>}
    <div ref={feed} className="tm-feed" onScroll={e=>{const el=e.currentTarget;keepBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<90}}>
      {query.isError?<div className="tm-empty">Сообщение недоступно<button className="tm-soft" onClick={()=>{toEnd();query.refetch()}}>Открыть диалог</button></div>:
      query.isLoading?<div className="tm-empty">Загружаем переписку…</div>:<>
        {start>(r.start||1)&&<button className="tm-soft" onClick={earlier}>Загрузить ещё</button>}
        {!history.length&&<div className="tm-empty">Напишите первое сообщение</div>}
        {history.map((m,i)=>{
          const mine=m.author===d.me
          return <div key={m.id} data-seq={m.seq}>
            {(!i||day(history[i-1].sent)!==day(m.sent))&&<div className="tm-date">{day(m.sent)===now()?'Сегодня':day(m.sent)}</div>}
            {m.seq===first&&<div className="tm-unread">Новые сообщения</div>}
            {m.system?<div className="tm-date">{m.body} · <ChatStamp iso={m.sent}/></div>:
              <div className={'tm-bubble '+(mine?'mine':'')} data-target={jump===m.seq}>
                {r.group&&!mine&&<b>{person(m.author)?.name}</b>}
                {m.body&&<p>{m.body}</p>}
                {m.files.map(f=><Attachment key={f.id} f={f}/>)}
                <small><ChatStamp iso={m.sent}/> {mine&&(!r.group&&Number(r.peer_read)>=m.seq?' · Прочитано':' · Отправлено')}</small>
              </div>}
          </div>
        })}
      </>}
    </div>
    {target>0&&last<r.seq&&!query.isError&&<div className="tm-line">
      {last>0&&r.seq-last>50&&<button className="tm-soft" onClick={()=>{
        setOlder(history);setTarget(last+25);keepBottom.current=false
      }}>Ещё 50 ↓</button>}
      <button className="tm-soft" onClick={toEnd}>К последним ↓</button>
    </div>}
    {writing&&<small className="tm-writing">{person(writing)?.name} печатает…</small>}
    {!r.group&&!peer?.active?<div className="tm-date">Сотрудник в архиве. Доступно только чтение.</div>:<>
      {draft.files.map((f,i)=><button className="tm-line tm-file" key={i} onClick={()=>update({...draft,files:draft.files.filter((_,j)=>j!==i)})}>{f.name}<X size={15}/></button>)}
      {failed&&<button className="tm-soft" disabled={busy||!online} onClick={send}>Не отправлено · Повторить</button>}
      <div className="tm-line tm-send">
        <label className="tm-icon"><Paperclip size={20}/><input aria-label="Прикрепить" disabled={busy} type="file" multiple accept=".jpg,.jpeg,.png,.pdf,.doc,.docx,.xls,.xlsx"
          onChange={e=>{attach(e.target.files);e.target.value=''}}/></label>
        <label className="tm-icon tm-mobile"><Camera size={20}/><input aria-label="Камера" disabled={busy} type="file" accept="image/*" capture="environment"
          onChange={e=>{attach(e.target.files);e.target.value=''}}/></label>
        <textarea placeholder="Сообщение…" aria-label="Сообщение" disabled={busy} rows={1} maxLength={4000}
          value={draft.text} onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files)}}}
          onChange={e=>{update({...draft,text:e.target.value});typing(r.id)}}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!e.shiftKey&&innerWidth>=768){e.preventDefault();void send()}}}/>
        <button className="tm-primary" aria-label="Отправить" disabled={!online||busy||(!draft.text.trim()&&!draft.files.length)} onClick={send}><Send size={18}/></button>
      </div>
    </>}
    {settings&&<Settings d={d} r={r} reload={reload} close={()=>show(false)}/>}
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
          <button type="button" className="tm-primary tm-compose" aria-label="Новый чат" title="Новый чат"
            disabled={pending} onClick={compose}><Plus size={21}/></button>
        </div>
      </div>
      <div className="ci-list">
        {pending?status:<RoomList d={d} rooms={rooms} q={q} id={id} compose={compose}/>}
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
        <Dialogue key={room.period+':'+jump} r={room} d={d} reload={reload} drafts={drafts} jump={jump}/>:
        <div className="tm-empty">Чат недоступен<Link className="tm-soft" to={chats}>Назад к чатам</Link></div>}
    </div>
  </div>
}

function RoomList({d,rooms,q,id,compose}:{d:Directory;rooms:Room[];q:string;id:string|null;compose:()=>void}){
  const {person}=lookup(d)
  const visible=rooms.filter(r=>normal([r.title,...r.users.map(person).map(p=>p?.name)].join(' ')).includes(normal(q)))
  if(!visible.length)return <div className="tm-empty">{q?'Чаты не найдены':'Пока нет переписки'}
    <button className="tm-soft" onClick={compose}>Начать диалог</button>
  </div>
  return visible.map(r=>{
    const peer=person(r.users.find(i=>i!==d.me)||null)
    return <Link key={r.id} className="tm-line tm-room" to={linkTo(r.id)} data-selected={id===r.id}>
      {!r.group&&peer?<Face p={peer}/>:<span className="tm-face"><Users size={19}/></span>}
      <span><b>{r.title||peer?.name||'Диалог'}</b><small>{r.preview}</small></span>
      <span><small>{r.seq>0&&<ChatStamp iso={r.updated} compact/>}</small>
        {!!r.unread&&<em>{r.unread}</em>}{r.muted&&<BellOff size={14}/>}</span>
    </Link>
  })
}
