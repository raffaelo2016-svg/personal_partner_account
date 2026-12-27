import {useEffect, useState} from 'react'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'
import api from '../api/client'
import {useAuthStore} from '../store/authStore'
import {extractErrorMessage} from '../utils/errors'

export const enabled = import.meta.env.VITE_TEAM_ENABLED === 'true'
export const home='/admin/team'
export const chats='/admin/chat/team'
export const linkTo = (id:string) => chats+'?room='+id
export type Person={
  role?:string; id:string; name:string; position:string|null; active:boolean; department:string|null
  manager:string|null; head:boolean; presence:'normal'|'busy'|'dnd'; favourite:boolean
  avatar:boolean; email:string; phone:string|null; hours:string|null; bio:string|null
  extension:string|null; topics:string[]; manage_team:boolean|null
}
export type Unit={id:string; name:string;lead:string|null}
export type Topic={id:string; name:string; aliases:string[]}
export type Directory={people:Person[];departments:Unit[];topics:Topic[];me:string;manage:boolean;super_admin:boolean;push_key:string}
export type Room={
  id:string; title:string|null; group:boolean; owner:string|null; users:string[]
  review?:boolean; start?:number; period:string; seq:number; seen:number; unread:number; first:number|null; muted:boolean
  peer_read:number|null; preview:string; updated:string
}
export type FileInfo={id:string;name:string;mime:string;size:number}
export type Post={id:string;seq:number;author:string;body:string;sent:string;system:boolean;files:FileInfo[]}
export function normal(value:string){
  return value.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ').trim()
}
export function lookup(d:Directory) {
  const people=new Map(d.people.map(p=>[p.id,p]))
  const units=new Map(d.departments.map(p=>[p.id,p]))
  const topics=new Map(d.topics.map(p=>[p.id,p]))
  const person=(id:string|null)=>people.get(id||'')
  const unit=(p:Person)=>units.get(p.department||'')
  const tags=(p:Person)=>p.topics.map(id=>topics.get(id)).filter((t):t is Topic=>!!t)
  const matches=(p:Person,q:string)=>normal(q).split(' ').every(word=>
    normal([p.name,p.position,p.email,unit(p)?.name,...tags(p).flatMap(t=>[t.name,...t.aliases])].join(' ')).includes(word))
  return {person,unit,tags,matches}
}
export const get=async <T>(path:string)=> (await api.get<T>('/team'+path)).data
export const put=async (path:string,body?:unknown)=> (await api.put('/team'+path,body)).data
export const upload={headers:{'Content-Type':'multipart/form-data'}}
export const create=async (users:string[],title?:string)=>
  (await api.post<{id:string}>('/team/rooms',{users,title})).data.id
export function error(e:unknown){
  const {message,status}=extractErrorMessage(e)
  toast.error(status && !message.startsWith('Request failed') ? message :
    status===422?'Проверьте заполнение полей':'Не удалось выполнить действие. Повторите попытку')
}
export function useRooms(){
  const uid=useAuthStore(s=>s.user?.id)
  return useQuery({queryKey:['team',uid,'rooms'],queryFn:()=>get<Room[]>('/rooms'),
    enabled:enabled&&!!uid,staleTime:0,refetchInterval:15000,refetchOnWindowFocus:true,retry:false,meta:{silent:true}})
}

let socket:WebSocket|undefined
export function typing(id:string){
  if(socket?.readyState===WebSocket.OPEN) socket.send(id)
}
export function useLive(available:boolean){
  const token=useAuthStore(s=>s.accessToken)
  const uid=useAuthStore(s=>s.user?.id)
  const qc=useQueryClient()
  useEffect(()=>{
    if(!enabled||!available||!uid||!token)return
    const sync=()=>{void qc.invalidateQueries({queryKey:['team',uid]})}
    let done=false, timer=0, delay=1000
    function connect(){
      const base=new URL(api.defaults.baseURL||'/api/v1',location.origin)
      const ws=new WebSocket((base.protocol==='https:'?'wss:':'ws:')+'//'+base.host+'/api/v1/ws/team')
      socket=ws
      ws.onopen=()=>ws.send(token!)
      ws.onmessage=e=>{
        if(done)return
        delay=1000
        const event=JSON.parse(e.data)
        if(event.type==='refresh') sync()
        else if(event.type==='client-chat'){
          void qc.invalidateQueries({queryKey:['clientChats',uid]})
          void qc.invalidateQueries({queryKey:['adminUnreadCount',uid]})
        }
        else if(event.type==='online') qc.setQueryData(['online',uid],event.ids)
        else if(event.type==='typing') window.dispatchEvent(new CustomEvent('teamtyping',{detail:event}))
      }
      ws.onclose=()=>{
        if(done)return
        qc.setQueryData(['online',uid],[])
        timer=window.setTimeout(connect,delay)
        delay=Math.min(30000,delay*2)
      }
    }
    connect()
    window.addEventListener('focus',sync)
    window.addEventListener('online',sync)
    return ()=>{
      done=true
      socket?.close()
      window.clearTimeout(timer)
      window.removeEventListener('focus',sync)
      window.removeEventListener('online',sync)
    }
  },[token,uid,qc,available])
}
export function useOnline(){
  const [online,set]=useState(navigator.onLine)
  useEffect(()=>{
    const update=()=>set(navigator.onLine)
    window.addEventListener('online',update)
    window.addEventListener('offline',update)
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}
  },[])
  return online
}
