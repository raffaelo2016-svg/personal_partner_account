import {toast} from 'sonner'
import {useLayoutEffect,useState} from 'react'
import {Link,useLocation} from 'react-router'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Bell,MessageCircle,Network,Plus,Users,Settings2} from 'lucide-react'
import {useAuthStore} from '../store/authStore'
import {type Directory,get,put,home,chats,useRooms,useOnline,error} from './core'
import {type Draft,ChatView,Composer} from './Chats'
import {DirectoryView} from './Directory'
import {Manage} from './Manage'
import {registered,subscribe,unregister} from './push'
import {Modal} from './ui'
import './team.css'

function Preferences({d,close,reload}:{d:Directory;close:()=>void;reload:()=>void}){
  const old=registered()
  const [preview,setPreview]=useState(!!old?.preview)
  const [silent,setSilent]=useState(!!old?.silent)
  const [busy,setBusy]=useState(false)
  async function save(off=false){
    setBusy(true)
    try{
      if(off)await unregister()
      else await subscribe(d.me,d.push_key,preview,silent)
      close()
    }catch(e){error(e)}finally{setBusy(false)}
  }
  return <Modal title="Доступность и уведомления" close={close}>
    <div className="tm-form">
      <label>Мой статус<select value={d.people.find(p=>p.id===d.me)?.presence}
        onChange={e=>put('/presence?value='+e.target.value).then(reload).catch(error)}>
        <option value="normal">В работе</option><option value="busy">Занят</option><option value="dnd">Не беспокоить</option>
      </select></label>
      <small>«Не беспокоить» приостанавливает уведомления на всех ваших устройствах.</small>
      <h3>Этот телефон или компьютер</h3>
      <label><input type="checkbox" defaultChecked={localStorage.getItem('tm-sound:'+d.me)!=='off'} onChange={e=>localStorage.setItem('tm-sound:'+d.me,e.target.checked?'on':'off')}/> Звук сообщений команды в кабинете</label>
      {'Notification' in window&&<button className="tm-soft" onClick={async()=>{
        const permission=await Notification.requestPermission()
        toast.info(permission==='granted'?'Уведомления рабочего стола разрешены':'Проверьте разрешения браузера')
      }}>Разрешить уведомления на рабочем столе</button>}
      <small>О новых сообщениях ваших клиентов сообщим без имени и текста.</small>
      <label><input type="checkbox" checked={preview} onChange={e=>setPreview(e.target.checked)}/> Показывать текст сообщений команды на экране блокировки</label>
      <label><input type="checkbox" checked={silent} onChange={e=>setSilent(e.target.checked)}/> Без звука, если устройство поддерживает</label>
      <button className="tm-primary" disabled={!d.push_key||busy} onClick={()=>save()}>{old?'Обновить настройки':'Включить уведомления'}</button>
      {!d.push_key&&<small>На этом сервере доставка push ещё не настроена.</small>}
      {old&&<button className="tm-soft" disabled={busy} onClick={()=>save(true)}>Отключить на этом устройстве</button>}
      <h3>Установить ЛКП</h3>
      <p>На iPhone откройте ЛКП в Safari, нажмите «Поделиться» → «На экран Домой». Включите уведомления из установленного приложения.</p>
      <p>На Android в меню Chrome выберите «Установить приложение». Если уведомления отключены, проверьте разрешение и фоновую работу в настройках телефона.</p>
    </div>
  </Modal>
}

export default function TeamPage(){
  const uid=useAuthStore(s=>s.user?.id)
  const loc=useLocation()
  const query=useQuery({queryKey:['team',uid,'directory'],queryFn:()=>get<Directory>('/directory'),staleTime:0,
    refetchOnWindowFocus:true,refetchInterval:60000,retry:false})
  const rooms=useRooms()
  const qc=useQueryClient()
  const reload=()=>{void qc.invalidateQueries({queryKey:['team',uid]})}
  const [drafts]=useState(()=>new Map<string,Draft>())
  useLayoutEffect(()=>{
    if(!rooms.data)return
    const active=new Set(rooms.data.map(r=>r.period))
    for(const id of drafts.keys())if(!active.has(id))drafts.delete(id)
  },[rooms.data,drafts])
  const online=useOnline()
  const [modal,setModal]=useState('')
  const [seed,setSeed]=useState<{ids:string[],name:string}>({ids:[],name:''})
  const isChat=loc.pathname===chats
  const params=new URLSearchParams(loc.search)
  const org=params.get('view')==='org'
  const detail=params.has(isChat?'room':'person')
  const group=(ids:string[]=[],name='')=>{setSeed({ids,name});setModal('compose')}
  const close=()=>setModal('')
  const d=query.data
  const unread=rooms.data?.reduce((sum,r)=>sum+r.unread,0)||0
  useLayoutEffect(()=>{
    const viewport=window.visualViewport
    const adjust=()=>document.documentElement.style.setProperty('--tm-h',(viewport?.height||window.innerHeight)+'px')
    adjust()
    viewport?.addEventListener('resize',adjust)
    window.addEventListener('resize',adjust)
    return ()=>{viewport?.removeEventListener('resize',adjust);window.removeEventListener('resize',adjust)}
  },[])
  const failed=query.isError||rooms.isError
  if(!isChat&&failed)return <div className="tm-empty">Не удалось открыть раздел. Проверьте доступ и соединение.
    <button className="tm-soft" onClick={reload}>Повторить</button></div>
  if(!isChat&&(!d||!rooms.data))return <div className="tm-empty">Загружаем команду…</div>
  return <div className={'tm '+(isChat?'tm-chat -m-4 lg:-m-8 ':'')+(detail?'tm-detail':'')}>
    {!isChat&&d&&<header className="tm-title">
      <div><h1>{org?'Структура':'Команда'}</h1>
        <small>{d.people.filter(p=>p.active).length+' сотрудников · Отделы '+d.departments.length}</small></div>
      <button className="tm-icon" aria-label="Уведомления и статус" onClick={()=>setModal('preferences')}><Bell size={19}/></button>
      {d.manage&&<button className="tm-icon" aria-label="Управление командой" onClick={()=>setModal('manage')}><Settings2 size={20}/></button>}
      <button className="tm-primary" aria-label="Новый чат" onClick={()=>group()}><Plus size={18}/><span>Новый чат</span></button>
    </header>}
    {!online&&!isChat&&<div role="status" className="tm-offline">Нет сети. Черновик сохранён до закрытия страницы.</div>}
    {isChat?<ChatView d={d} rooms={rooms.data} reload={reload} drafts={drafts} compose={()=>group()}
      preferences={()=>setModal('preferences')} failed={failed} online={online}/>:d&&
      <DirectoryView d={d} reload={reload} group={group}/>}
    <nav className="tm-mobile tm-nav">
      <Link to={home} aria-current={!isChat&&!org}><Users size={19}/>Сотрудники</Link>
      <Link to={home+'?view=org'} aria-current={!isChat&&org}><Network size={19}/>Структура</Link>
      <Link to={chats} aria-current={isChat}><MessageCircle size={19}/>Чаты{!!unread&&<em>{unread}</em>}</Link>
    </nav>
    {d&&modal==='preferences'&&<Preferences d={d} close={close} reload={reload}/>}
    {d&&modal==='compose'&&<Composer d={d} close={close} reload={reload} seed={seed}/>}
    {d&&modal==='manage'&&<Manage d={d} close={close} reload={reload}/>}
  </div>
}
