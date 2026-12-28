import {useRef,useState} from 'react'
import {Check,CheckCheck,Copy,Ellipsis,Forward,ListChecks,PenLine,Pin,Reply,Smile,Trash2} from 'lucide-react'
import {toast} from 'sonner'
import ChatStamp from '../components/ChatStamp'
import {lookup,type Room,type Directory,type Post,type FileInfo,type Quote} from './core'
import {Files} from './Files'
import {Modal} from './ui'

export type Action=(posts:Post[],action:string,value?:string,target?:string)=>Promise<boolean>
export const faces=['👍','❤️','🔥','😂','😮','😢','👎','✅','👀','🙏']
export const excerpt=(p:Post)=>p.body||p.files.map(f=>f.name).join(', ')
export function Quoted({q,d,go}:{q:Quote;d:Directory;go:()=>void}){
  return <button className="tm-quote" onClick={go} title="Перейти к сообщению">
    <b>{q.author===d.me?'Вы':lookup(d).person(q.author)?.name||'Коллега'}</b>
    <span>{[q.body,...q.names].filter(Boolean).join(' · ')}</span>
  </button>
}
export function Text({body}:{body:string}){
  return <p>{body.split(/(https?:\/\/[^\s<>]+)/gi).map((s,i)=>i%2?
    <a key={i} href={s} target="_blank" rel="noopener noreferrer">{s}</a>:s)}</p>
}
export async function copyText(posts:Post[]){
  try{await navigator.clipboard.writeText(posts.map(excerpt).join('\n'));toast.success('Скопировано')}
  catch{toast.error('Браузер не разрешил копирование')}
}
type Props={m:Post;r:Room;d:Directory;photos:FileInfo[];writable:boolean;act:Action
  reply:(m:Post)=>void;go:(seq:number)=>void;select:(m:Post)=>void;edit:(m:Post)=>void
  selected:boolean;selecting:boolean;forward:(posts:Post[])=>void;highlight:boolean}
export function Message({m,r,d,photos,writable,act,reply,go,select,edit,selected,selecting,forward,highlight}:Props){
  const [menu,set]=useState('')
  const gesture=useRef({x:0,y:0,timer:0,time:0,ignoreUntil:-1})
  const {person}=lookup(d)
  const name=(id:string)=>id===d.me?'Вы':person(id)?.name||'Коллега'
  const mine=m.author===d.me
  const receipts=m.receipts||[]
  const read=receipts.filter(x=>x.seen).length
  const delivered=receipts.filter(x=>x.delivered).length
  const status=read?(r.group?'Прочитали '+read+' из '+receipts.length:'Прочитано'):
    delivered?(r.group?'Доставлено '+delivered+' из '+receipts.length:'Доставлено'):'Отправлено'
  const poll=m.poll
  const close=()=>set('')
  const react=(v:string)=>{close();void act([m],'react',v)}
  const remove=(all:boolean)=>{
    if(window.confirm(all?'Удалить сообщение у всех участников?':'Скрыть это сообщение у вас?')){
      void act([m],all?'delete':'hide');close()
    }
  }
  if(m.hidden)return null
  if(m.deleted)return <div className="tm-date">Сообщение удалено</div>
  const interactive=(target:EventTarget)=>(target as HTMLElement).closest('a,button,input,dialog')
  return <div className={'tm-bubble '+(mine?'mine':'')} data-target={highlight} data-picked={selected}
    onClick={e=>{if(!interactive(e.target)&&!window.getSelection()?.toString()){
      if(selecting)select(m)
      else if(writable&&e.detail<=1&&e.timeStamp>gesture.current.ignoreUntil)reply(m)
    }}}
    onDoubleClick={e=>{if(!interactive(e.target)&&writable&&!selecting){window.getSelection()?.removeAllRanges();reply(m)}}}
    onContextMenu={e=>{if(!interactive(e.target)&&!window.getSelection()?.toString()){e.preventDefault();set('actions')}}}
    onTouchStart={e=>{
      if(interactive(e.target))return
      const t=e.touches[0],g=gesture.current
      g.x=t.clientX;g.y=t.clientY
      g.ignoreUntil=e.timeStamp+900
      g.timer=window.setTimeout(()=>{g.time=0;set('actions')},550)
    }}
    onTouchMove={()=>clearTimeout(gesture.current.timer)}
    onTouchCancel={()=>clearTimeout(gesture.current.timer)}
    onTouchEnd={e=>{
      const g=gesture.current,t=e.changedTouches[0]
      clearTimeout(g.timer)
      if(!writable||interactive(e.target)||selecting)return
      if(Math.abs(t.clientY-g.y)>28)return
      if(Math.abs(t.clientX-g.x)>60){reply(m);return}
      if(Date.now()-g.time<310){react('👍');g.time=0}else g.time=Date.now()
    }}>
    {selecting&&<button className="tm-tiny" aria-pressed={selected} onClick={()=>select(m)}>{selected?'✓ Выбрано':'Выбрать'}</button>}
    {r.group&&!mine&&<b>{name(m.author)}</b>}
    {m.forwarded&&<small>Переслано</small>}
    {m.pinned&&<span className="tm-tiny"><Pin size={13}/>Закреплено</span>}
    {m.mentions?.includes(d.me)&&<b className="tm-tiny">@ Вас упомянули</b>}
    {m.reply&&<Quoted q={m.reply} d={d} go={()=>go(m.reply!.seq)}/>}
    {m.body&&<Text body={m.body}/>}
    {poll&&<div className="tm-poll">{poll.options.map((option,i)=>{
      const voters=Object.keys(poll.votes).filter(id=>poll.votes[id]===i)
      return <button key={i} disabled={!writable} aria-pressed={poll.votes[d.me]===i} title={voters.map(name).join(', ')}
        onClick={()=>act([m],'vote',String(i))}>{poll.votes[d.me]===i?'✓ ':''}{option} · {voters.length}</button>
    })}</div>}
    <Files post={m} photos={photos}/>
    {m.reactions&&<div className="tm-reactions">{Object.entries(m.reactions).map(([emoji,users])=>
      <button key={emoji} title={users.map(name).join(', ')} disabled={!writable} aria-pressed={users.includes(d.me)}
        onClick={()=>react(emoji)}>{emoji} {users.length}</button>)}</div>}
    <div className="tm-meta">
      {writable&&<><button className="tm-tiny" aria-label="Ответить" title="Ответить с цитатой" onClick={()=>reply(m)}><Reply size={15}/> <span>Ответить</span></button>
        <button className="tm-tiny" aria-label="Реакции" title="Реакции" onClick={()=>set('emoji')}><Smile size={16}/></button></>}
      <button className="tm-tiny tm-receipt" onClick={()=>set('info')} title="Сведения о сообщении">
        {m.edited&&'изм. '}<ChatStamp iso={m.sent}/>
        {mine&&<span data-read={!!read}>{delivered||read?<CheckCheck size={18}/>:<Check size={16}/>} {status}</span>}
      </button>
      <button className="tm-tiny" aria-label="Действия с сообщением" onClick={()=>set('actions')}><Ellipsis size={18}/></button>
    </div>
    {menu&&<Modal title={menu==='info'?'Сведения о сообщении':menu==='emoji'?'Реакции':'Сообщение'} close={close}>
      <p className="tm-excerpt">{excerpt(m)}</p>
      {menu!=='info'&&writable&&<div className="tm-emotes">{faces.map(v=>
        <button key={v} aria-pressed={m.reactions?.[v]?.includes(d.me)} onClick={()=>react(v)}>{v}</button>)}</div>}
      {menu==='actions'&&<div className="tm-actions">
        {writable&&<button onClick={()=>{close();reply(m)}}><Reply/>Ответить</button>}
        <button onClick={()=>{void copyText([m]);close()}}><Copy/>Копировать</button>
        {writable&&<button onClick={()=>{close();forward([m])}}><Forward/>Переслать</button>}
        <button onClick={()=>{close();select(m)}}><ListChecks/>Выбрать</button>
        {mine&&writable&&<button onClick={()=>{close();edit(m)}}><PenLine/>Изменить</button>}
        {writable&&<button onClick={()=>{void act([m],m.pinned?'unpin':'pin');close()}}><Pin/>{m.pinned?'Открепить':'Закрепить'}</button>}
        <button onClick={()=>set('info')}><CheckCheck/>Сведения</button>
        <button onClick={()=>remove(false)}><Trash2/>Удалить у меня</button>
        {mine&&writable&&<button className="tm-danger" onClick={()=>remove(true)}><Trash2/>Удалить у всех</button>}
      </div>}
      {Object.entries(m.reactions||{}).map(([v,users])=><div key={v} className="tm-member">{v} {users.map(name).join(', ')}</div>)}
      {menu==='info'&&<>
        <h3>{name(m.author)} · <ChatStamp iso={m.sent}/></h3>
        {receipts.map(x=><div className="tm-member" key={x.user}><b>{name(x.user)}</b>
          <small>{x.delivered?'Доставлено':'Доставка не подтверждена'} {x.received&&<ChatStamp iso={x.received}/>}</small>
          <small>{x.seen?'Прочитано':'Не прочитано'} {x.opened&&<ChatStamp iso={x.opened}/>}</small>
        </div>)}
      </>}
    </Modal>}
  </div>
}
