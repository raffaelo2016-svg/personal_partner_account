import {useCallback,useEffect,useRef,useState} from 'react';
import axios from 'axios';
import {portal,type Person,useAction} from './shared';
import {Workspace} from './Workspace';
import logo from './logo.png';
import hero from './hero.jpg';

export default function ClientPortal(){
 const [token,setToken]=useState(()=>new URLSearchParams(window.location.hash.slice(1)).get('invite')||'');
 const [person,setPerson]=useState<Person|null>(null);
 const [loading,ready]=useState(!token);
 const [network,offline]=useState(false);
 const seq=useRef(0);
 const {error,busy,run}=useAction();
 const load=useCallback(async()=>{
  const n=++seq.current;
  try{const {data}=await portal.get<Person>('/me');if(n===seq.current){setPerson(data);offline(false)}}
  catch(err){if(n!==seq.current)return;setPerson(null);offline(!(axios.isAxiosError(err)&&err.response?.status===401))}
  finally{if(n===seq.current)ready(false)}
 },[]);
 useEffect(()=>{
   if(token){window.history.replaceState(window.history.state,'',window.location.pathname);return;}
   void load();
   const timer=setInterval(()=>{if(!document.hidden)void load()},20000);
   const update=()=>void load();
   window.addEventListener('focus',update);
   return ()=>{seq.current++;clearInterval(timer);window.removeEventListener('focus',update)};
 },[load,token]);
 return <div className="ipp clientportal">
 <header className="irow between"><div className="irow"><img width={150} src={logo} alt="ЮРИТЕХ"/><sup>®</sup><b>Личный кабинет</b></div>
 {person&&<button disabled={busy} onClick={()=>void run(async()=>{await portal.post('/logout');seq.current++;setPerson(null)})}>Выйти</button>}</header>
 <main>
 {loading?<p>Загружаем кабинет…</p>:network?<section className="ipanel"><p>Не удалось получить данные.</p><button onClick={()=>void load()}>Повторить</button></section>:
 person?person.state==='review'?<section className="ipanel narrow"><h1>Проверяем данные</h1><p>Анкета передана сотруднику. После проверки личности доступ откроется автоматически. Для следующего входа используйте почту и пароль.</p><button onClick={()=>void load()}>Проверить статус</button></section>:
 <Workspace key={person.id} p={person} staff={false} update={load}/>:<div className="iwinter" style={{backgroundImage:`url(${hero})`}}>
 <section className="ipanel"><h1>{token?'Регистрация по приглашению':'Вход в кабинет'}</h1>
 <p>{token?'Укажите почту, на которую оформлено приглашение. После регистрации сотрудник проверит данные.':'Для первого входа откройте персональную ссылку от сотрудника ЮРИТЕХ.'}</p>
 <form onSubmit={ev=>{
  ev.preventDefault();const data=new FormData(ev.currentTarget);
  void run(async()=>{
   const account={email:String(data.get('email')).trim(),password:data.get('password')};
   if(token){await portal.post('/register',{...account,token,name:data.get('name'),phone:String(data.get('phone')).replace(/[ ()-]/g,'')});ready(true);setToken('')}
   else {await portal.post('/login',account);await load()}
  });
 }}>
 {token&&<><label>Фамилия, имя и отчество<input name="name" autoComplete="name" required maxLength={250}/></label>
 <label>Телефон<input type="tel" name="phone" autoComplete="tel" required maxLength={30}/></label></>}
 <label>Почта<input name="email" type="email" required autoComplete="username"/></label>
 <label>{token?'Придумайте пароль от 10 символов':'Пароль'}<input name="password" required type="password" minLength={10} autoComplete={token?'new-password':'current-password'}/></label>
 {error&&<p role="alert">{error}</p>}<button className="iblue" disabled={busy}>{token?'Зарегистрироваться':'Войти'}</button>
 </form>{token?<a href="/individual">Уже есть кабинет? Войти</a>:<small>Если вы забыли пароль, обратитесь к вашему специалисту.</small>}</section>
 </div>}
 {person&&error&&<p role="alert">{error}</p>}
 </main></div>;
}
