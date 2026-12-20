import axios from 'axios';
import {useRef, useState, type ReactNode} from 'react';
import './portal.css';

export const admin='/admin/individuals';
export const portal=axios.create({
  baseURL:(import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/,'')+'/individual',
  headers:{'X-Individual-Action':'1'},withCredentials:true,
});
export const stages=['Сбор документов','Подготовка заявления','Заявление подано','Рассмотрение заявления','Реструктуризация','Реализация имущества','Завершение дела'];
export const names:Record<string,string>={review:'Проверка данных',contract:'Оформление договора',active:'Активен',invited:'Приглашён',revoked:'Доступ отозван'};
export type Entry={id:string;kind:string;staff:boolean;when:string;text:string;due?:string;reference?:string};
export type Person={id:string;state:string;kind:'full'|'au';stage:string;email:string;name:string;owner?:string;case_number?:string;origin?:string;phone?:string;client_id?:string;submitted_name?:string;can_verify?:boolean;price:number;months:number;paid:number;agreement?:string;signed_on?:string;first_due?:string;invite_until?:string;events:Entry[]};
export const money=(n:number)=>n.toLocaleString('ru-RU')+' ₽';
export const date=(s?:string)=>s?s.slice(0,10).split('-').reverse().join('.'):'—';
export const kind=(p:Person)=>p.kind==='full'?'ЮРИТЕХ':'Арбитражное управление';
export function errorText(err:unknown){
 const d=axios.isAxiosError(err)?err.response?.data?.detail:null;
 if(typeof d==='string')return d;
 if(axios.isAxiosError(err)&&err.response?.status===429)return 'Слишком много попыток. Повторите позже.';
 if(axios.isAxiosError(err)&&err.response?.status===422)return 'Проверьте обязательные поля и формат данных.';
 return 'Не удалось выполнить действие. Проверьте соединение и обновите страницу.';
}
export function useAction(){
 const [busy,set]=useState(false),[error,show]=useState(''),lock=useRef(false);
 async function run(task:()=>Promise<void>){
  if(lock.current)return;
  lock.current=true;set(true);show('');
  try{await task()}catch(e){show(errorText(e))}finally{lock.current=false;set(false)}
 }
 return {busy,error,run};
}
export function Status({p}:{p:Person}){return <span className={'ibadge '+p.state}>{names[p.state]}</span>}
export function KV({name,children}:{name:string;children:ReactNode}){return <div className="ikv"><span>{name}</span><b>{children||'—'}</b></div>}
export function Invite({token,done}:{token:string;done:()=>void}){
 const link=location.origin+'/individual#invite='+token;
 const [msg,set]=useState('');
 return <section className="ipanel"><h2>Персональная ссылка</h2><p>Ссылка действует 72 часа и открывается для регистрации один раз. Передайте её клиенту лично. При закрытии она исчезнет из карточки.</p>
 <input aria-label="Персональная ссылка" readOnly value={link} onFocus={e=>e.target.select()}/>
 <div className="irow"><button className="iblue" onClick={async()=>{try{await navigator.clipboard.writeText(link);set('Скопировано')}catch{set('Выделите ссылку и скопируйте вручную')}}}>Копировать ссылку</button><button onClick={done}>Закрыть</button>{msg}</div></section>
}
export function schedule(p:Person){
 if(!p.first_due||!p.months)return [];
 const [y,m,d]=p.first_due.split('-').map(Number);
 let left=p.paid;
 return Array.from({length:p.months},(_,i)=>{
  const dt=new Date(y,m+i,0);
  dt.setDate(Math.min(dt.getDate(),d));
  const amount=Math.floor(p.price/p.months)+(i===p.months-1?p.price%p.months:0);
  const remaining=Math.max(0,amount-left);
  left=Math.max(0,left-amount);
  return {date:dt.toLocaleDateString('ru-RU'),amount,remaining};
 });
}
export function Terms({p}:{p:Person}){
 if(p.kind!=='full')return null;
 const rows=schedule(p);
 return <section className="ipanel"><h2>{p.agreement?'Договор № '+p.agreement:'Условия договора'}</h2>
 {p.signed_on&&<KV name="Дата договора">{date(p.signed_on)}</KV>}
 <KV name="Стоимость услуг">{money(p.price)}</KV>
 <KV name="Рассрочка">{p.months} мес. по {money(Math.floor(p.price/p.months))}</KV>
 {p.price%p.months>0&&<small>Последний платёж с учётом остатка — {money(Math.floor(p.price/p.months)+p.price%p.months)}</small>}
 {p.agreement&&<><KV name="Оплачено">{money(p.paid)}</KV><progress value={p.paid} max={p.price}/><KV name="Осталось">{money(p.price-p.paid)}</KV>
 <details><summary>График платежей</summary>{rows.map(row=><KV key={row.date} name={row.date}>{row.remaining?money(row.remaining):'Внесён'}</KV>)}</details></>}
 </section>
}
