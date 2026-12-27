import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Headphones } from 'lucide-react';
import { Link } from 'react-router';
import api from '../api/client';
import { useAuthStore } from '../store/authStore';
import { useRooms } from '../team/core';
import './inbox.css';

const paths = {
  admin: '/admin/chat', clients: '/admin/chat/clients', team: '/admin/chat/team',
  tasks: '/admin/chat?tab=tasks', tech_support: '/admin/chat?tab=tech_support',
};
type Section = keyof typeof paths;
type Counts = Record<Exclude<Section,'team'>,number>;
const labels = {admin:'Партнёры', clients:'Клиенты', team:'Команда', tasks:'Задачи', tech_support:'Техподдержка'};

export function useCounts(){
  const uid = useAuthStore(s => s.user?.id);
  return useQuery({
    queryKey:['adminUnreadCount',uid],
    queryFn:async () => (await api.get<Counts>('/admin/client-chats/counts')).data,
    enabled:!!uid, staleTime:3000, refetchInterval:15000, retry:false, meta:{silent:true}, gcTime:0,
  });
}

export function lastChat(uid:string|undefined, team:boolean, support:boolean){
  try {
    const section = sessionStorage.getItem('chat-tab:'+uid) as Section;
    if (section === 'team' && !team || section === 'tech_support' && !support) return paths.admin;
    if (Object.prototype.hasOwnProperty.call(paths,section)) return paths[section];
  } catch { /* Private browsing */ }
  return paths.admin;
}

export function Navigation({active,connected=true,actions}:{active:Section;connected?:boolean;actions?:ReactNode}){
  const user = useAuthStore(s => s.user);
  const rooms = useRooms();
  const counts = useCounts();
  const [online,setOnline] = useState(navigator.onLine);
  useEffect(()=>{
    try { if(user) sessionStorage.setItem('chat-tab:'+user.id,active); } catch { /* Optional preference */ }
  },[active,user]);
  useEffect(()=>{
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    return () => { window.removeEventListener('online',update); window.removeEventListener('offline',update); };
  },[]);
  const ready = online && connected && !counts.isError;
  function tab(key:Section){
    const n = key==='team' ? rooms.data?.reduce((a,r)=>a+r.unread,0) : counts.data?.[key];
    const support = key==='tech_support';
    const counter = !!n && <span className="ci-counter">{n>99?'99+':n}</span>;
    return <Link key={key} role="tab" aria-selected={active===key} to={paths[key]}
      aria-label={labels[key]} title={labels[key]+(n?' · '+n+' непрочитанных':'')}
      aria-description={key==='clients' ? 'Чат с клиентами скоро заработает' : undefined}
      className={support?'ci-support':'ci-tab'}>
      {support ? <Headphones size={19}/> : labels[key]}
      {key==='clients' ? (
        <span className="ci-tab-status">
          <span className="ci-soon">Скоро</span>
          {counter}
        </span>
      ) : counter}
    </Link>;
  }
  return <div className="ci-nav" role="tablist" aria-label="Тип чата">
    <div className="ci-title">
      <strong>{active==='tech_support'?'Техподдержка':'Чаты'}</strong>
      <span data-ready={ready}>{!online?'Нет сети':ready?'В сети':'Переподключение…'}</span>
      {actions}
      {user?.role==='super_admin' && tab('tech_support')}
    </div>
    <div className="ci-tabs">{tab('admin')}{tab('clients')}{(rooms.data || active==='team') && tab('team')}{tab('tasks')}</div>
  </div>;
}
