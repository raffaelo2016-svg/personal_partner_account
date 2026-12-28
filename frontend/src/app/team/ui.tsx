import {useEffect,useRef,useState,type ReactNode} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Search,X} from 'lucide-react'
import api from '../api/client'
import {useAuthStore} from '../store/authStore'
import {type Person} from './core'

export function useBlob(path:string,load:boolean){
  const [url,set]=useState('')
  useEffect(()=>{
    if(!load)return
    let alive=true, local=''
    api.get<Blob>('/team'+path,{responseType:'blob'}).then(({data})=>{
      if(alive){local=URL.createObjectURL(data);set(local)}
    }).catch(()=>{})
    return ()=>{alive=false;if(local)URL.revokeObjectURL(local);set('')}
  },[path,load])
  return url
}
export function Face({p,size=43}:{p:Person;size?:number}){
  const url=useBlob('/people/'+p.id+'/avatar',p.avatar)
  const text=p.name.split(/\s+/).slice(0,2).map(s=>s[0]).join('')
  return <span className="tm-face" aria-hidden style={{width:size,height:size,fontSize:size*.34,
      background:['#dceaff','#d6f1ec','#ece3ff','#ffe8d4','#deeffe'][p.name.charCodeAt(0)%5]}}>
    {url?<img src={url} alt=""/>:text}
  </span>
}
export function Status({p,detail=false}:{p:Person;detail?:boolean}){
  const uid=useAuthStore(s=>s.user?.id)
  const {data=[]}=useQuery<string[]>({queryKey:['online',uid],enabled:false})
  const online=data.includes(p.id)
  return <span className="tm-status" data-live={p.active&&online}>
    {!p.active?'В архиве':p.presence==='busy'?'Занят':p.presence==='dnd'?'Не беспокоить':online?'В сети':detail&&p.last_seen?'Последний визит · '+new Date(p.last_seen*1000).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}):'В работе'}
  </span>
}
export function SearchBox({value,onChange,placeholder='Имя, отдел или вопрос'}:{value:string;onChange:(s:string)=>void;placeholder?:string}){
  return <label className="tm-search"><Search size={18}/><input type="search" value={value}
    aria-label={placeholder} placeholder={placeholder} onChange={e=>onChange(e.target.value)}/></label>
}
export function Modal({title,close,children,styleName=''}:{styleName?:string;title:string;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} onCancel={e=>{e.stopPropagation();close()}} aria-label={title} className={'tm-modal '+styleName}>
    <div className="tm-line"><h2>{title}</h2><button className="tm-icon" aria-label="Закрыть" onClick={close}><X/></button></div>
    {children}
  </dialog>
}
