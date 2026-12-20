import {useAuthStore} from '../store/authStore';
import {useState} from 'react';
import {Link,useSearchParams} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {Plus,Search,ChevronRight} from 'lucide-react';
import api from '../api/client';
import {fetchAdminClient} from '../api/clients';
import {admin,Invite,kind,names,Status,type Person,useAction} from './shared';
import home from './home.png';
import check from './check.png';
import clock from './clock.png';
import doc from './doc.png';

type Result={items:Person[];counts:Record<string,number>;total:number};
export default function Registry(){
 const userId=useAuthStore(s=>s.user?.id);
 const [params,setParams]=useSearchParams();
 const caseId=params.get('case')||'';
 const [create,setCreate]=useState(!!caseId),[type,setType]=useState(caseId?'au':'full');
 const [search,setSearch]=useState(''),[q,setQ]=useState(''),[group,setGroup]=useState(''),[state,setState]=useState('');
 const [page,setPage]=useState(1),[invite,setInvite]=useState<{token:string;id:string}>();
 const {busy,error,run}=useAction();
 const linked=useQuery({queryKey:['individual-origin',userId,caseId],enabled:!!caseId,queryFn:()=>fetchAdminClient(caseId)});
 const list=useQuery({queryKey:['individuals',userId,q,group,state,page],gcTime:0,queryFn:async()=> (await api.get<Result>(admin,{params:{q,kind:group||undefined,state,page}})).data,refetchInterval:30000});
 const counts=list.data?.counts||{};
 const count=Object.values(counts).reduce((a,b)=>a+b,0);
 const close=()=>{setCreate(false);setParams({},{replace:true});setType('full')};
 if(invite)return <div className="ipp"><Invite token={invite.token} done={()=>{setInvite(undefined);close();void list.refetch()}}/><Link to={admin+'/'+invite.id}>Открыть карточку →</Link></div>;
 if(create)return <div className="ipp"><button onClick={close}>← Вернуться в реестр</button><section className="ipanel narrow"><h1>Пригласить клиента</h1>
 {caseId?<p>Арбитражное управление · Приглашение по существующему делу</p>:<div className="irow"><button className={type==='full'?'iblue':''} onClick={()=>setType('full')}>ЮРИТЕХ · Договор</button><button className={type==='au'?'iblue':''} onClick={()=>setType('au')}>Арбитражное управление</button></div>}
 {caseId&&!linked.data?<p>{linked.isError?'Не удалось найти дело':'Загружаем дело…'}</p>:
 <form onSubmit={ev=>{
   ev.preventDefault();const fd=new FormData(ev.currentTarget);
   void run(async()=>{const {data}=await api.post(admin,{kind:type,name:fd.get('name'),email:fd.get('email'),origin:fd.get('origin')||'',client_id:caseId||null,case_number:fd.get('case_number')||'',...(type==='full'?{price:Number(fd.get('price')),months:Number(fd.get('months'))}:{})});setInvite(data)});
 }}>
 <label>Фамилия, имя и отчество<input name="name" readOnly={!!caseId} defaultValue={linked.data?.full_name} required maxLength={250}/></label>
 <label>Электронная почта для регистрации<input type="email" name="email" defaultValue={linked.data?.email||''} required/></label>
 {type==='full'?<div className="igrid"><label>Стоимость, ₽<input name="price" type="number" required min={1} max={100000000} defaultValue={150000}/></label><label>Месяцев рассрочки<input name="months" type="number" min={1} max={120} defaultValue={10} required/></label></div>:<>
 <label>Источник · виден сотрудникам<input name="origin" placeholder="Партнёр, СРО, ИФНС" required maxLength={150} defaultValue={linked.data?.partner_name||''}/></label>
 <label>Номер дела, если присвоен<input name="case_number" readOnly={!!linked.data?.case_number} defaultValue={linked.data?.case_number||''} maxLength={100}/></label></>}
 <small>Письмо не отправляется автоматически. Скопируйте ссылку после создания.</small>
 {error&&<p role="alert">{error}</p>}<button className="iblue" disabled={busy}>Создать приглашение</button>
 </form>}</section></div>;
 return <div className="ipp"><div className="irow between"><h1>Физические лица</h1><button className="iblue" onClick={()=>setCreate(true)}><Plus size={19}/>Пригласить клиента</button></div>
 <div className="icounters">{[['','Всего клиентов',home],['active','Активные кабинеты',check],['review','Проверка данных',clock],['contract','Оформление договора',doc]].map(([k,t,img])=><button key={k} className={state===k?'ipick':''} onClick={()=>{setState(k);setPage(1);setGroup('');setSearch('');setQ('')}}><span>{t}<b>{list.data?k?counts[k]||0:count:'—'}</b></span><img alt="" src={img}/></button>)}</div>
 <section className="ipanel"><div className="irow between"><div className="irow">{[['','Все'],['full','ЮРИТЕХ'],['au','Арбитражное управление']].map(([k,t])=><button key={k} className={group===k?'ipick':''} onClick={()=>{setGroup(k);setPage(1)}}>{t}</button>)}</div>
 <form className="irow" onSubmit={ev=>{ev.preventDefault();setPage(1);setQ(search)}}><input style={{width:220}} type="search" value={search} onChange={ev=>{setSearch(ev.target.value);if(!ev.target.value){setQ('');setPage(1)}}} placeholder="ФИО, почта или дело"/><button aria-label="Найти"><Search size={17}/></button></form></div>
 {list.isError?<p role="alert">Не удалось загрузить данные. <button onClick={()=>void list.refetch()}>Повторить</button></p>:list.isPending?<p>Загрузка…</p>:!list.data.items.length?<p>{count?'По вашим условиям ничего не найдено.':'Здесь появятся клиенты, которым вы создадите приглашения.'}</p>:<>
 <div className="itable ih"><span>Клиент</span><span>Направление</span><span>Этап</span><span>Кабинет</span><span>Ответственный</span></div>
 {list.data.items.map(p=><Link className="itable" key={p.id} to={admin+'/'+p.id}><div><strong>{p.name}</strong><small>{p.case_number||p.email}</small></div><span>{kind(p)}</span><span>{p.state==='active'?p.stage:names[p.state]}</span><Status p={p}/><span>{p.owner||'—'}</span><ChevronRight size={18}/></Link>)}</>}
 <div className="irow"><small>Найдено {list.data?.total??0}</small>{page>1&&<button onClick={()=>setPage(page-1)}>Назад</button>}{page*25<(list.data?.total||0)&&<button onClick={()=>setPage(page+1)}>Далее</button>}</div>
 </section></div>;
}
