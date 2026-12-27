import {useEffect,useRef,useState} from 'react'
import {Link,useNavigate,useSearchParams} from 'react-router'
import {ArrowLeft,ChevronDown,MessageCircle,Minus,Plus,Star,Users,Network} from 'lucide-react'
import {type Directory,type Person,normal,lookup,home,linkTo,create,put,error} from './core'
import {Face,SearchBox,Status} from './ui'
import {Edit} from './Manage'

export function DirectoryView({d,reload,group}:{d:Directory;reload:()=>void;group:(ids:string[],name:string)=>void}){
  const nav=useNavigate()
  const [params,set]=useSearchParams()
  const [edit,setEdit]=useState(false)
  const [zoom,setZoom]=useState(1)
  const {person,unit,tags,matches}=lookup(d)
  const org=params.get('view')==='org', selected=params.get('person'), filter=params.get('filter')||''
  const q=params.get('q')||'', dep=params.get('department')||''
  const count=Math.max(20,Number(params.get('limit'))||20)
  const more=useRef<HTMLButtonElement>(null)
  function update(values:Record<string,string>,push=false){
    const next=new URLSearchParams(params)
    for(const [key,value] of Object.entries(values)){if(value)next.set(key,value);else next.delete(key)}
    if(!values.limit&&!('person' in values))next.delete('limit')
    set(next,{replace:!push})
  }
  const pick=(id:string)=>update({person:id},true)
  const write=(p:Person)=>create([p.id]).then(id=>{reload();nav(linkTo(id))}).catch(error)
  const change=(path:string)=>put(path).then(reload).catch(error)
  const active=d.people.filter(u=>u.active)
  const fav=active.filter(u=>u.favourite)
  const list=d.people.filter(p=>(filter==='archive'?!p.active:p.active)&&(!dep||dep===p.department)
    &&(filter!=='stars'||p.favourite)&&matches(p,q)).sort((a,b)=>a.name.localeCompare(b.name,'ru'))
  const p=person(selected)||(!selected&&!org?list[0]:undefined)
  useEffect(()=>{
    const el=more.current
    if(!el||!window.IntersectionObserver||innerWidth>=768)return
    const observer=new IntersectionObserver(([entry])=>{if(entry.isIntersecting)el.click()})
    observer.observe(el)
    return ()=>observer.disconnect()
  },[count,list.length,org,selected])
  const personButton=(u:Person)=><button key={u.id} className="tm-line tm-person" aria-pressed={p?.id===u.id} onClick={()=>pick(u.id)}>
    <Face p={u}/><span><b>{u.name}</b><small>{u.position||'Сотрудник'}</small></span>
  </button>
  const tree=(u:Person,members:Person[],depth=0):React.ReactNode=>{
    const children=members.filter(m=>m.manager===u.id)
    if(!children.length)return personButton(u)
    return <div key={u.id}>{personButton(u)}
      <details className="tm-branch" open={depth<1||members.some(x=>x.id===selected)}>
        <summary>Подчинённые · {children.length}</summary>
        {children.map(child=>tree(child,members,depth+1))}
      </details></div>
  }
  const head=active.find(u=>u.head)
  const missing=active.filter(u=>!u.department||(!u.head&&(!u.manager||!person(u.manager)?.active)))
  const colleagues=p&&active.filter(m=>m.department===p.department&&m.id!==p.id)
  return <div className={'tm-columns '+(selected?'tm-selected':'')}>
    <div className="tm-index">
      <div className="tm-tabs tm-desktop">
        <button aria-pressed={!org} onClick={()=>update({view:'',person:''},true)}><Users size={16}/>Сотрудники</button>
        <button aria-pressed={org} onClick={()=>update({view:'org',person:''},true)}><Network size={16}/>Структура компании</button>
      </div>
      <div className="tm-panel">
        <div className="tm-tools">
          {!org&&<SearchBox value={q} onChange={q=>update({q,person:'',limit:''})}/>}
          <select aria-label="Отдел" value={dep} onChange={e=>update({department:e.target.value,person:'',limit:''})}>
            <option value="">Все отделы</option>{d.departments.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          {!org?<select aria-label="Фильтр" value={filter} onChange={e=>update({filter:e.target.value,person:'',limit:''})}>
            <option value="">В работе</option><option value="stars">Избранные</option><option value="archive">В архиве</option>
          </select>:<div className="tm-desktop tm-line">
            <button className="tm-icon" aria-label="Уменьшить" onClick={()=>setZoom(Math.max(.8,zoom-.1))}><Minus/></button>
            {Math.round(zoom*100)}%
            <button className="tm-icon" aria-label="Увеличить" onClick={()=>setZoom(Math.min(1.4,zoom+.1))}><Plus/></button>
          </div>}
        </div>
        {!org?<>{!q&&!dep&&!filter&&fav.length>0&&<>
          <h3>Избранные</h3>
          <div className="tm-stars">{fav.slice(0,4).map(u=><button key={u.id} title={'Написать · '+u.name} onClick={()=>write(u)}>
            <Face p={u} size={48}/><span>{u.name.split(' ')[0]}</span></button>)}</div></>}
          <h3>{q||dep||filter?'Найдено':'Все сотрудники'} · {list.length}</h3>
          {list.slice(0,count).map(u=>{
            const topic=tags(u).find(t=>[t.name,...t.aliases].some(n=>normal(n).includes(normal(q))))||tags(u)[0]
            return <div key={u.id} className="tm-row" data-selected={u.id===p?.id}>
              <button onClick={()=>pick(u.id)} className="tm-result">
                <Face p={u}/><span><b>{u.name}</b><small>{[u.position,unit(u)?.name,!u.active?'В архиве':''].filter(Boolean).join(' · ')}</small></span>
                <span className="tm-tag">{topic?.name}</span>
              </button>
              {u.active&&u.id!==d.me&&<button className="tm-icon" aria-label={'Написать · '+u.name} onClick={()=>write(u)}><MessageCircle size={18}/></button>}
            </div>
          })}
          {!list.length?<div className="tm-empty">Сотрудники не найдены<button className="tm-soft" onClick={()=>set({})}>Сбросить фильтры</button></div>:
            <div className="tm-count">Показано {Math.min(count,list.length)} из {list.length}
              {count<list.length&&<button ref={more} className="tm-soft" onClick={()=>update({limit:String(count+20)})}>Показать ещё</button>}</div>}
        </>:<div className="tm-tree" style={{fontSize:zoom+'em'}}>
          {head&&<div className="tm-head">{personButton(head)}</div>}
          {!d.departments.length&&<p className="tm-empty">Подразделения ещё не созданы</p>}
          {d.departments.filter(u=>!dep||u.id===dep).map(u=>{
            const members=active.filter(m=>m.department===u.id)
            const roots=members.filter(m=>!members.some(x=>x.id===m.manager))
            const lead=person(u.lead)
            return <details key={u.id} open={p?.department===u.id||person(d.me)?.department===u.id||!!dep}>
              <summary><span><b>{u.name} · {members.length}</b><small>{lead?.active?lead.name:'Руководитель не назначен'}</small></span><ChevronDown size={16}/></summary>
              {roots.map(m=>tree(m,members))}
              <button className="tm-soft" onClick={()=>group(members.map(m=>m.id),u.name)}>Создать группу</button>
            </details>
          })}
          {d.manage&&missing.length>0&&<details><summary>Вне структуры · {missing.length}</summary>{missing.map(personButton)}</details>}
        </div>}
      </div>
    </div>
    <aside className="tm-panel tm-profile" key={p?.id}>
      <div className="tm-cover">
        <button className="tm-icon tm-mobile" aria-label="К списку" onClick={()=>update({person:''})}><ArrowLeft/></button>
        {p&&p.id!==d.me&&<button className="tm-icon" aria-label="Избранное" aria-pressed={p.favourite}
          onClick={()=>change('/people/'+p.id+'/favourite?value='+!p.favourite)}><Star fill={p.favourite?'#ffbc36':'none'}/></button>}
      </div>
      {!p?<div className="tm-empty">{selected?'Сотрудник недоступен':'Выберите сотрудника в структуре компании'}</div>:<>
        <Face p={p} size={94}/><h2>{p.name}</h2><p>{p.position}</p><Status p={p}/>
        {p.active&&p.id!==d.me&&<button className="tm-primary" onClick={()=>write(p)}><MessageCircle size={17}/>Написать</button>}
        {tags(p).length>0&&<section><h3>По каким вопросам обращаться</h3>{tags(p).map(t=><p key={t.id}>· {t.name}</p>)}</section>}
        <section><h3>{unit(p)?.name||'Отдел не указан'}</h3>
          {person(p.manager)&&<><small>Руководитель</small>{personButton(person(p.manager)!)}</>}
          {unit(p)?.lead&&p.manager!==unit(p)?.lead&&person(unit(p)!.lead)&&<><small>Руководитель отдела</small>{personButton(person(unit(p)!.lead)!)}</>}
          {p.department&&<Link to={home+'?view=org&department='+p.department}>В структуре · {colleagues?.length} коллег</Link>}
        </section>
        <section><h3>Рабочие контакты</h3><a href={'mailto:'+p.email}>{p.email}</a>
          {p.phone&&<p>{p.phone} {p.extension&&'доб. '+p.extension}</p>}<p>{p.hours}</p><p>{p.bio}</p></section>
        {p.active&&<Link className="tm-soft" to={'/admin/tasks?manager_id='+p.id}>Задачи сотрудника</Link>}
        {d.manage&&p.role&&<small>Роль · {p.role==='super_admin'?'Супер-администратор':'Администратор'}</small>}
        {d.manage&&p.active&&<button className="tm-soft" onClick={()=>setEdit(true)}>Редактировать</button>}
        {d.manage&&p.id!==d.me&&(d.super_admin||(p.active&&p.role!=="super_admin"))&&<button className="tm-soft" onClick={()=>{
          if(window.confirm((p.active?'Отправить в архив и закрыть доступ':'Восстановить доступ')+' · '+p.name+'?'))
            change('/people/'+p.id+'/active?value='+!p.active)
        }}>{p.active?'В архив':'Восстановить доступ'}</button>}
        {edit&&<Edit d={d} p={p} close={()=>setEdit(false)} reload={reload}/>}
      </>}
    </aside>
  </div>
}
