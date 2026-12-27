import {useState,type FormEvent} from 'react'
import {Link} from 'react-router'
import {useQuery} from '@tanstack/react-query'
import {toast} from 'sonner'
import api from '../api/client'
import {type Directory,type Person,type Room,put,get,upload,error,lookup} from './core'
import {Modal} from './ui'

type Props={d:Directory;close:()=>void;reload:()=>void}
export function Edit({d,p,close,reload}:Props&{p:Person}){
  const [boss,setBoss]=useState(p.head)
  const [tags,setTags]=useState(p.topics)
  const [busy,setBusy]=useState(false)
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const photo=form.get('photo') as File
    setBusy(true)
    try{
      const result=await put('/people/'+p.id,{name:form.get('name'),email:form.get('email'),position:form.get('position'),
        manager:boss?null:form.get('manager'),department:form.get('department'),head:boss,
        phone:form.get('phone'),extension:form.get('extension'),topics:tags,
        manage_team:d.super_admin?form.has('manage'):null})
      if(result.review_groups)toast.info('Отдел изменён. Проверьте состав рабочих групп')
      if(photo?.size){
        const payload=new FormData()
        payload.append('file',photo)
        await api.put('/team/people/'+p.id+'/avatar',payload,upload)
      }
      close()
    }catch(e){error(e)}finally{setBusy(false);reload()}
  }
  return <Modal title="Карточка сотрудника" close={close}><form className="tm-form" onSubmit={save}>
    <label>ФИО<input required name="name" defaultValue={p.name} maxLength={120}/></label>
    <label>Должность<input required name="position" defaultValue={p.position||''} maxLength={120}/></label>
    <label>Рабочая почта<input required name="email" type="email" readOnly={!d.super_admin} defaultValue={p.email}/></label>
    <label>Отдел<select required name="department" defaultValue={p.department||''}>
      <option value="">Выберите отдел</option>{d.departments.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select></label>
    <label><input type="checkbox" checked={boss} onChange={e=>setBoss(e.target.checked)}/> Глава компании</label>
    {!boss&&<label>Непосредственный руководитель<select name="manager" required defaultValue={p.manager||''}>
      <option value="">Выберите руководителя</option>{d.people.filter(u=>u.active&&u.id!==p.id).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select></label>}
    <label>Рабочий телефон<input name="phone" defaultValue={p.phone||''} maxLength={30}/></label>
    <label>Добавочный<input name="extension" defaultValue={p.extension||''} maxLength={12}/></label>
    <label>Фото<input name="photo" type="file" accept="image/png,image/jpeg,image/webp"/></label>
    <b>Темы работы · {tags.length} из 5</b>
    {d.topics.map(t=><label key={t.id}><input type="checkbox" checked={tags.includes(t.id)}
      disabled={tags.length===5&&!tags.includes(t.id)} onChange={e=>setTags(e.target.checked?[...tags,t.id]:tags.filter(i=>i!==t.id))}/>
      {' '}{t.name}{tags[0]===t.id?' · основная':''}</label>)}
    {d.super_admin&&<label><input type="checkbox" name="manage" defaultChecked={!!p.manage_team}/> Управление командой</label>}
    <button className="tm-primary" disabled={busy}>Сохранить</button>
  </form></Modal>
}

export function Manage({d,close,reload}:Props){
  const [mode,setMode]=useState('departments')
  const [id,setId]=useState('')
  const dep=d.departments.find(x=>x.id===id)
  const topic=d.topics.find(x=>x.id===id)
  const orphan=useQuery({queryKey:['team',d.me,'orphan'],queryFn:()=>get<Room[]>('/orphaned')})
  const {person}=lookup(d)
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    try{
      await put('/'+mode,{id:id||null,name:data.get('name'),...(mode==='topics'?
        {aliases:String(data.get('aliases')).split(',').map(x=>x.trim()).filter(Boolean)}:{lead:data.get('lead')||null})})
      reload();close()
    }catch(e){error(e)}
  }
  return <Modal title="Управление командой" close={close}>
    {d.super_admin&&<Link className="tm-primary" to="/admin/admins?invite=1">Пригласить сотрудника</Link>}
    <div className="tm-tabs">
      {['departments','topics'].map((v,i)=><button key={v} aria-pressed={mode===v} onClick={()=>{setMode(v);setId('')}}>
        {i?'Темы работы':'Отделы'}</button>)}
    </div>
    <form className="tm-form" onSubmit={save} key={mode+id}>
      <select aria-label="Справочник" value={id} onChange={e=>setId(e.target.value)}>
        <option value="">Создать запись</option>
        {(mode==='topics'?d.topics:d.departments).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <label>Название<input name="name" required minLength={2} maxLength={100} defaultValue={dep?.name||topic?.name}/></label>
      {mode==='topics'?<label>Синонимы через запятую<input name="aliases" defaultValue={topic?.aliases.join(', ')}/></label>:
        <label>Руководитель отдела<select name="lead" defaultValue={dep?.lead||''}>
          <option value="">Руководитель не назначен</option>
          {d.people.filter(u=>u.active).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
        </select></label>}
      <button className="tm-primary">Сохранить</button>
    </form>
    {orphan.data?.map(r=><section key={r.id}><h3>{r.title} · назначьте владельца</h3>
      {r.users.map(id=><button key={id} className="tm-soft" onClick={()=>{
        api.patch('/team/rooms/'+r.id,{action:'recover',user:id}).then(reload).catch(error)
      }}>{person(id)?.name}</button>)}</section>)}
  </Modal>
}
