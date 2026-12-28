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
  last_seen?:number; role?:string; id:string; name:string; position:string|null; active:boolean; department:string|null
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
  admins?:string[]; info?:{photo?:string; description?:string}
  prefs?:{pin?:boolean; star?:boolean; unread?:boolean}; mute_until?:string
  author?:string; delivered?:number; dnd?:boolean; mentioned?:boolean
  peer_read:number|null; preview:string; updated:string
}
export type FileInfo={id:string;name:string;mime:string;size:number}
export type Quote={id:string;seq:number;author:string;body:string;names:string[]}
export type Receipt={user:string;seen:boolean;delivered:boolean;received?:string;opened?:string}
export type Post={
  room:string;reply?:Quote;receipts?:Receipt[];reactions?:Record<string,string[]>;mentions?:string[]
  edited?:string;deleted?:boolean;hidden?:boolean;forwarded?:boolean;pinned?:boolean
  poll?:{options:string[];votes:Record<string,number>}
  id:string;seq:number;author:string;body:string;sent:string;system:boolean;files:FileInfo[]}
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
  useTeamAlerts(available)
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

function useTeamAlerts(available:boolean){
  const uid=useAuthStore(s=>s.user?.id)
  const {data, dataUpdatedAt}=useRooms()
  const [last]=useState(()=>new Map<string,number>())
  const [pending]=useState(()=>new Set<string>())
  useEffect(()=>{
    if(!available||!uid||!data){last.clear();return}
    const ready=last.has('ready')
    for(const r of data){
      const previous=last.get(r.period)??0
      last.set(r.period,r.seq)
      if(!r.first)continue
      const since=Math.max(r.start||1,(r.delivered??r.seen)+1)
      // Acknowledge only after the device actually receives the message batch.
      if(since<=r.seq&&!pending.has(r.period)){
        pending.add(r.period)
        void get<Post[]>('/rooms/'+r.id+'/messages?before='+Math.min(since+50,r.seq+1))
          .then(batch=>{
            const tail=batch[batch.length-1]
            if(tail&&useAuthStore.getState().user?.id===uid)return put('/rooms/'+r.id+'/delivered?seq='+tail.seq)
          }).catch(()=>{}).finally(()=>pending.delete(r.period))
      }
      if(!ready||previous>=r.seq||r.author===uid||!r.author||r.muted||r.dnd)continue
      const active=document.hasFocus()&&location.pathname===chats&&new URLSearchParams(location.search).get('room')===r.id
      if(active&&!r.mentioned)continue
      const title=r.mentioned?'Вас упомянули в группе':'Новое сообщение команды'
      const open=()=>location.assign(linkTo(r.id)+'&seq='+r.seq)
      toast(title,{id:r.period,description:r.title||'Личный диалог',action:{label:'Открыть',onClick:open}})
      if(!document.hasFocus()&&'Notification' in window&&Notification.permission==='granted'&&!localStorage.getItem('team-device')){
        try{const n=new Notification(title,{tag:r.id,silent:true});n.onclick=()=>{window.focus();open();n.close()}}catch{/* mobile uses Web Push */}
      }
      if(localStorage.getItem('tm-sound:'+uid)!=='off'&&window.AudioContext&&navigator.userActivation?.hasBeenActive){
        const ctx=new AudioContext()
        const tone=ctx.createOscillator(), gain=ctx.createGain()
        tone.frequency.value=720
        gain.gain.setValueAtTime(.05,ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.18)
        tone.connect(gain).connect(ctx.destination)
        tone.start();tone.stop(ctx.currentTime+.2);tone.onended=()=>void ctx.close()
      }
    }
    last.set('ready',1)
  },[available,uid,dataUpdatedAt,data,last,pending])
}
