import {useEffect,useState} from 'react'
import {useNavigate} from 'react-router'
import {BellOff,Pin,Star,Users,X} from 'lucide-react'
import api from '../api/client'
import {lookup,chats,error,upload,linkTo,type Room,type Directory,type Post} from './core'
import {Face,Modal,SearchBox,Status,useBlob} from './ui'
import {Files,image} from './Files'
import {Text} from './Message'
import ChatStamp from '../components/ChatStamp'

export function GroupIcon({r}:{r:Room}){
  const url=useBlob('/rooms/'+r.id+'/avatar?v='+encodeURIComponent(r.info?.photo||''),!!r.info?.photo)
  return <span className="tm-face">{url?<img src={url} alt=""/>:<Users size={19}/>}</span>
}
export function title(d:Directory,r:Room){
  return r.title||lookup(d).person(r.users.find(i=>i!==d.me)||null)?.name||'Диалог'
}
export function Finder({d,rooms,r,close,initial=''}:{d:Directory;rooms:Room[];r?:Room;close:()=>void;initial?:string}){
  const [q,search]=useState('')
  const [kind,tab]=useState(initial)
  const [day,date]=useState('')
  const [posts,set]=useState<Post[]>([])
  const [more,next]=useState(false)
  const [busy,wait]=useState(false)
  const [failed,fail]=useState(false)
  const [cursor,page]=useState<Post>()
  const [retry,again]=useState(0)
  const nav=useNavigate()
  const {person}=lookup(d)
  const active=!!(q.trim()||day||kind)
  useEffect(()=>{
    if(!active){wait(false);return}
    const controller=new AbortController()
    wait(true);fail(false)
    const timer=setTimeout(async()=>{
      try{
        const {data}=await api.post('/team'+(r?'/rooms/'+r.id:'')+'/search',
          {text:q,kind,day:day||null,before:cursor?.seq,cursor:cursor?.id},{signal:controller.signal})
        if(!controller.signal.aborted){set(old=>cursor?[...old,...data.items]:data.items);next(data.more)}
      }catch{if(!controller.signal.aborted)fail(true)}
      finally{if(!controller.signal.aborted)wait(false)}
    },250)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[q,day,kind,cursor,r?.id,retry,active])
  function clear(){page(undefined);set([]);next(false);fail(false)}
  const photos=posts.flatMap(p=>p.files.filter(image))
  return <Modal styleName="tm-aside" title={r?'История чата':'Поиск по всем чатам команды'} close={close}>
    <div className="tm-find">
      <input type="search" autoFocus={!initial} maxLength={150} aria-label="Текст или имя файла" placeholder="Текст или имя файла" value={q} onChange={e=>{clear();search(e.target.value)}}/>
      <input type="date" aria-label="Дата сообщения" value={day} onChange={e=>{clear();date(e.target.value)}}/>
    </div>
    <div className="tm-filters">{Object.entries({'':'Все',media:'Медиа',docs:'Документы',links:'Ссылки',pins:'Закреплённые'}).map(([k,label])=>
      <button key={k} aria-pressed={k===kind} onClick={()=>{if(k!==kind){clear();tab(k)}}}>{label}</button>)}</div>
    {!active&&<small>Введите текст, выберите дату или раздел.</small>}
    {posts.map(p=>{
      const room=rooms.find(x=>x.id===p.room)
      const shown=p.files.filter(f=>kind==='media'?image(f):kind==='docs'?!image(f):true)
      return room&&<div className="tm-hit" key={p.id}>
        <b>{!r&&title(d,room)+' · '}{person(p.author)?.name}</b>
        <small><ChatStamp iso={p.sent}/></small>
        <Text body={p.body}/>
        <Files post={{...p,files:shown}} photos={photos}/>
        <button className="tm-tiny" onClick={()=>{close();nav(linkTo(p.room)+'&seq='+p.seq)}}>Перейти к сообщению →</button>
      </div>
    })}
    {busy?<small>Поиск…</small>:failed?<button className="tm-soft" onClick={()=>again(retry+1)}>Повторить поиск</button>:
      active&&!posts.length?<p>Ничего не найдено</p>:more&&<button className="tm-soft" onClick={()=>page(posts[posts.length-1])}>Показать ещё</button>}
  </Modal>
}

export function Panel({d,r,reload,close,find}:{d:Directory;r:Room;reload:()=>void;close:()=>void;find:(kind:string)=>void}){
  const nav=useNavigate()
  const [name,rename]=useState(r.title||'')
  const [description,describe]=useState(r.info?.description||'')
  const [q,search]=useState('')
  const {matches,person,unit}=lookup(d)
  const owner=d.me===r.owner
  const manager=owner||r.admins?.includes(d.me)
  const peer=person(r.users.find(x=>x!==d.me)||null)
  const path='/team/rooms/'+r.id
  async function change(action:string,user?:string,hours=0){
    if(['remove','transfer','leave','admin','demote'].includes(action)&&!window.confirm('Подтвердите изменение состава или прав в группе'))return
    try{
      await api.patch(path,{action,user,title:name,description,hours})
      if(action==='leave'||action==='unread'){close();nav(chats,{replace:true})}
      if(action==='add')search('')
      reload()
    }catch(e){error(e)}
  }
  async function photo(file?:File){
    if(!file)return
    const body=new FormData();body.append('file',file)
    try{await api.post(path+'/avatar',body,upload);reload()}catch(e){error(e)}
  }
  return <Modal styleName="tm-aside" title={r.group?'Группа':'Собеседник'} close={close}>
    {r.group?<div className="tm-line"><GroupIcon r={r}/><div><b>{r.title}</b><small>{r.info?.description}</small></div></div>:
      peer&&<div className="tm-line"><Face p={peer} size={60}/><div><b>{peer.name}</b>
        <small>{[peer.position,unit(peer)?.name].filter(Boolean).join(' · ')}</small><Status p={peer} detail/></div></div>}
    <div className="tm-actions">{Object.entries({media:'Медиа',docs:'Документы',links:'Ссылки',pins:'Закреплённые'}).map(([k,label])=>
      <button key={k} onClick={()=>find(k)}>{label}</button>)}</div>
    <h3>Диалог</h3>
    <div className="tm-actions">
      <button onClick={()=>change(r.prefs?.pin?'unpin':'pin')}><Pin/>{r.prefs?.pin?'Открепить':'Закрепить'}</button>
      <button onClick={()=>change(r.prefs?.star?'unstar':'star')}><Star/>{r.prefs?.star?'Из избранного':'В избранное'}</button>
      <button onClick={()=>change(r.prefs?.unread?'clear':'unread')}>{r.prefs?.unread?'Снять отметку':'Оставить непрочитанным'}</button>
    </div>
    <h3>Уведомления</h3>
    {r.muted?<button className="tm-soft" onClick={()=>change('unmute')}><BellOff size={17}/>Включить {r.mute_until&&<>· отключены до <ChatStamp iso={r.mute_until}/></>}</button>:
      <div className="tm-filters"><small>Без звука</small>{[[1,'На час'],[24,'На сутки'],[0,'Бессрочно']].map(([h,label])=>
        <button key={h} onClick={()=>change('mute',undefined,Number(h))}>{label}</button>)}</div>}
    {r.group&&<>
      {manager&&<>
        <h3>Настройки группы</h3>
        <label>Фото до 5 МБ<input type="file" accept=".jpg,.jpeg,.png,.webp" onChange={e=>void photo(e.target.files?.[0])}/></label>
        <div className="tm-line"><input aria-label="Название" maxLength={80} value={name} onChange={e=>rename(e.target.value)}/>
          <button className="tm-soft" onClick={()=>change('rename')}>Сохранить</button></div>
        <div className="tm-line"><textarea aria-label="Описание" placeholder="Описание" maxLength={500} value={description} onChange={e=>describe(e.target.value)}/>
          <button className="tm-soft" onClick={()=>change('describe')}>Сохранить</button></div>
      </>}
      {owner&&r.review&&<button className="tm-soft" onClick={()=>change('reviewed')}>Состав проверен</button>}
      <h3>Участники · {r.users.length}</h3>
      {r.users.map(id=>{
        const admin=r.admins?.includes(id)
        return <div key={id} className="tm-line tm-member">
          <span>{person(id)?.name}{r.owner===id?' · владелец':admin?' · администратор':''}</span>
          {owner&&id!==d.me&&<><button onClick={()=>change(admin?'demote':'admin',id)}>{admin?'Снять права':'Назначить админом'}</button>
            <button onClick={()=>change('transfer',id)}>Передать группу</button></>}
          {manager&&id!==d.me&&id!==r.owner&&(owner||!admin)&&<button className="tm-icon" aria-label="Исключить" onClick={()=>change('remove',id)}><X size={16}/></button>}
        </div>
      })}
      {manager&&<>
        <SearchBox value={q} onChange={search} placeholder="Добавить коллегу"/>
        {q&&d.people.filter(p=>p.active&&!r.users.includes(p.id)&&matches(p,q)).map(p=>
          <button className="tm-soft" key={p.id} onClick={()=>change('add',p.id)}>Добавить · {p.name}</button>)}
      </>}
      <button className="tm-soft" onClick={()=>change('leave')}>Выйти из группы</button>
    </>}
  </Modal>
}
