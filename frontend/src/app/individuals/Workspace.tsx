import {ClientThread} from '../inbox/ClientChats';
import {useState} from 'react';
import {Link} from 'react-router';
import {admin,portal,Terms,KV,Status,kind,stages,schedule,money,type Entry,type Person,useAction,Invite,date} from './shared';
import api from '../api/client';
import {useAuthStore} from '../store/authStore';
import hero from './hero.jpg';

export function Workspace({p,staff,update}:{p:Person;staff:boolean;update:()=>Promise<unknown>}){
 const [tab,set]=useState('Обзор'),[token,show]=useState('');
 const {error,run,busy}=useAction();
 const superAdmin=useAuthStore(s=>s.user?.role==='super_admin');
 const active=p.state==='active',contract=p.state==='contract',full=p.kind==='full',open=active||contract;
 const tabs=['Обзор',...(open?['Документы','Сообщения']:[]),...(full?['Договор и платежи']:[]),...(staff?['Заметки','История']:[])];
 const base=admin+'/'+p.id;
 const apiPath=staff?base:'';
 const http=staff?api:portal;
 const entries=p.events||[];
 const files=entries.filter(x=>x.kind==='file'||x.kind==='offer');
 const offers=entries.filter(x=>x.kind==='offer');
 const paid=entries.filter(x=>x.kind==='payment');
 const next=schedule(p).find(r=>r.remaining);
 const send=(action:string,values:Record<string,unknown>={},form?:HTMLFormElement)=>void run(async()=>{
  const nonce=crypto.randomUUID();
  const {data}=staff?await api.post(base+'/actions',{action,nonce,...values}):await portal.post('/message',{nonce,text:values.text});
  if(data.token)show(data.token);
  form?.reset();await update();
 });
 const download=(file:Entry)=>void run(async()=>{
  const {data}=await http.get(apiPath+'/files/'+file.id,{responseType:'blob'});
  const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=file.text;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
 });
 const upload=(title:string,offer=false,chat=false)=><form onSubmit={e=>{
  e.preventDefault();const form=e.currentTarget;const body=new FormData(form);
  void run(async()=>{await http.post(apiPath+'/files'+(offer?'?offer=true':chat?'?chat=true':''),body,{headers:{'Content-Type':undefined}});form.reset();await update()});
 }}><label>{title}<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" required/></label>
 <small>PDF, JPEG или PNG до 10 МБ. Файл увидят клиент и сотрудник.</small><button disabled={busy} className="iblue">Загрузить</button></form>;
 const compose=(action:string,label:string,title:string)=><form onSubmit={ev=>{
  ev.preventDefault();const form=ev.currentTarget;send(action,Object.fromEntries(new FormData(form)),form);
 }}><label>{label}<textarea name="text" required maxLength={3000} rows={3}/></label>{action==='request'&&<label>Предоставить до<input name="due" type="date" required/></label>}<button disabled={busy} className="iblue">{title}</button></form>;
 const events=(modes:string[])=>entries.filter(r=>!modes.length||modes.includes(r.kind)).map(r=><div className="ievent" key={r.id}><small>{new Date(r.when).toLocaleString('ru-RU')} · {r.staff?'Сотрудник':'Клиент'}</small><div>{r.kind==='chat_file'?<button disabled={busy} onClick={()=>download(r)}>↓ {r.text}</button>:r.text}</div>{r.due&&<small>До {date(r.due)}</small>}</div>);
 const docs=files.map(r=>{
 const answer=entries.find(t=>t.reference===r.id&&['accept','return','activate'].includes(t.kind));
 return <div key={r.id} className="ievent"><small>{r.kind==='offer'?'Проект договора':r.staff?'От специалиста':'От клиента'} · {date(r.when)}</small>
 <button disabled={busy} onClick={()=>download(r)}>↓ {r.text}</button>
 {answer?<p>{answer.text}</p>:!r.staff&&staff?<div className="irow"><button disabled={busy} onClick={()=>send('accept',{reference:r.id})}>Принять</button><button disabled={busy} onClick={()=>{const text=prompt('Что нужно исправить?');if(text?.trim())send('return',{reference:r.id,text})}}>На исправление</button></div>:!r.staff?<small>На проверке</small>:null}</div>
 });
 const terms=<><Terms p={p}/>{offers.length>0&&<section className="ipanel"><h2>Проект договора</h2><button onClick={()=>download(offers[0])}>↓ {offers[0].text}</button></section>}</>;
 return <div className="ipp">
 {staff?<><Link to={admin}>← Все физические лица</Link><div className="irow between"><h1>{p.name}</h1><Status p={p}/></div><p>{kind(p)} · {p.owner}</p></>:
 <div className="ihero" style={{backgroundImage:`linear-gradient(90deg,#e6f3ff 4%,#e7f3ffbb 36%,transparent 70%), url(${hero})`}}><div><small>{full?'ЮРИТЕХ · Банкротство':p.case_number||'Моё дело'}</small><h1>{p.name}</h1><strong>{contract?'Оформление договора':p.stage}</strong></div></div>}
 {token&&<Invite token={token} done={()=>show('')}/>}
 <div className="irow itabs">{tabs.map(t=><button key={t} className={t===tab?'iblue':''} onClick={()=>set(t)}>{t}</button>)}</div>
 {error&&<p role="alert">{error}</p>}
 {tab==='Обзор'&&<div className="igrid"><div>
 {staff&&p.state==='review'&&<section className="ipanel"><h2>Подтверждение личности</h2>
 <KV name="В приглашении">{p.name}</KV><KV name="В анкете">{p.submitted_name}</KV><KV name="Телефон">{p.phone}</KV><KV name="Почта">{p.email}</KV>
 {p.can_verify?<form onSubmit={ev=>{ev.preventDefault();if(confirm('Открыть доступ именно этому клиенту?'))send('approve')}}>
 <label className="iagree"><input type="checkbox" required/>Я сверил личность и контакт с клиентом по независимому каналу</label>
 <button disabled={busy} className="iblue">{full&&!p.agreement?'Открыть оформление договора':'Подтвердить доступ'}</button></form>:<p>Требуется сотрудник с правом проверки клиентов.</p>}</section>}
 {contract&&<section className="ipanel"><h2>Оформление договора</h2>{staff?<>{upload('Проект договора для клиента',true)}
 {p.can_verify&&<details><summary>Зарегистрировать подписанный экземпляр</summary><p>Сначала загрузите подписанный файл в «Документы» или получите его от клиента.</p>
 <form onSubmit={ev=>{ev.preventDefault();if(confirm('Подтверждаете наличие договора с подписями сторон?'))send('activate',Object.fromEntries(new FormData(ev.currentTarget)))}}>
 <label>Проверенный экземпляр<select required name="reference"><option value="">Выберите файл</option>{files.filter(f=>f.kind==='file'&&!entries.some(e=>e.reference===f.id&&e.kind==='return')).map(f=><option value={f.id} key={f.id}>{f.text} · {new Date(f.when).toLocaleString('ru-RU')}</option>)}</select></label>
 <label>Номер договора<input required name="text" maxLength={100}/></label><label>Дата подписания<input required name="signed" type="date"/></label><label>Дата первого платежа<input required name="due" type="date"/></label>
 <button disabled={busy} className="iblue">Подключить кабинет</button></form></details>}</>:<>
 {offers.length?<><p>Изучите договор. Если вы согласны, распечатайте и подпишите его, затем загрузите подписанный экземпляр для проверки.</p><button onClick={()=>download(offers[0])}>Скачать проект договора</button>{upload('Подписанный экземпляр')}</>:<p>Юрист готовит договор. Здесь появится файл для ознакомления и подписания.</p>}
 {files.some(f=>!f.staff)&&<button onClick={()=>set('Документы')}>Проверить статус документов</button>}</>}</section>}
 {staff&&<section className="ipanel"><h2>Контакты и доступ</h2><KV name="Почта">{p.email}</KV><KV name="Телефон">{p.phone}</KV><KV name="Источник">{p.origin}</KV>
 {p.client_id&&<Link to={'/admin/clients/'+p.client_id}>Открыть связанное дело →</Link>}
 {p.invite_until&&<p>Приглашение действует до {new Date(p.invite_until).toLocaleString('ru-RU')}</p>}
 <div className="irow">{['invited','revoked'].includes(p.state)&&<button disabled={busy} onClick={()=>{if(confirm('Прежняя ссылка перестанет работать. Создать новую?'))send('reissue')}}>Выпустить ссылку</button>}
 {p.state!=='revoked'&&(p.can_verify||!open)&&<button disabled={busy} onClick={()=>{if(confirm('Отозвать приглашение и закрыть вход? При повторном подключении понадобится новая регистрация и проверка.'))send('revoke')}}>Отозвать доступ</button>}</div></section>}
 {active&&<section className="ipanel"><h2>{full?'Мой путь':'Данные дела'}</h2><KV name="Текущий этап">{p.stage}</KV><KV name="Номер дела">{p.case_number}</KV>
 {staff?<form onSubmit={ev=>{ev.preventDefault();send('stage',{text:new FormData(ev.currentTarget).get('text')})}}>
 <label>Этап в кабинете физлица<select name="text" defaultValue={p.stage}>{stages.map(x=><option key={x}>{x}</option>)}</select></label><button disabled={busy}>Сохранить этап</button></form>:events(['stage'])}</section>}
 </div><div>
 {open&&<section className="ipanel"><h2>{staff?'Работа с клиентом':'Ваш специалист'}</h2><p>{p.owner}</p>
 <div className="irow"><button className="iblue" onClick={()=>set('Сообщения')}>Написать сообщение</button><button onClick={()=>set('Документы')}>{staff?'Запросить документ':'Мои документы'}</button></div>
 {events(['message','request','return','accept']).slice(0,3)}</section>}
 {next&&<section className="ipanel"><h2>Ближайший платёж</h2><h1>{money(next.remaining)}</h1><p>Срок по графику · {next.date}</p></section>}
 {full&&terms}
 </div></div>}
 {tab==='Документы'&&open&&<div className="igrid"><section className="ipanel"><h2>Файлы</h2>{upload('Добавить документ')}{docs}</section><section className="ipanel"><h2>Запросы</h2>{staff&&compose('request','Что предоставить','Запросить документ')}{events(['request','accept','return'])}</section></div>}
 {tab==='Сообщения'&&open&&(staff?<section className="ci-card">
 <div className="ci-header"><b>{p.name}</b><Link to={'/admin/chat/clients?person='+p.id}>В чаты ↗</Link></div>
 <ClientThread key={p.id} id={p.id} name={p.name}/>
 </section>:<section className="ipanel"><h2>{p.owner}</h2>{compose('message','Сообщение','Отправить')}
 <details><summary>Прикрепить файл</summary>{upload('Вложение',false,true)}</details>
 {events(['message','chat_file'])}</section>)}
 {tab==='Договор и платежи'&&full&&<div className="igrid"><div>{terms}</div><section className="ipanel"><h2>История поступлений</h2>
 {staff&&superAdmin&&active&&p.paid<p.price&&<form onSubmit={ev=>{ev.preventDefault();const form=ev.currentTarget;const amount=Number(new FormData(form).get('amount'));if(confirm('Подтверждаете получение '+money(amount)+'?'))send('payment',{amount},form)}}>
 <label>Получено, ₽<input type="number" required min={1} max={p.price-p.paid} name="amount"/></label><small>Только учёт уже поступивших средств по договору.</small><button disabled={busy}>Зарегистрировать платёж</button></form>}
 {paid.length?events(['payment']):<p>Платежей пока нет</p>}</section></div>}
 {staff&&tab==='Заметки'&&<section className="ipanel"><h2>Только для сотрудников</h2>{compose('note','Заметка','Сохранить')}{events(['note'])}</section>}
 {staff&&tab==='История'&&<section className="ipanel">{events([])}</section>}
 </div>;
}
