import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {AtSign,Camera,ChartNoAxesColumn,FileText,Paperclip,Send,Smile,X} from 'lucide-react'
import {toast} from 'sonner'
import api from '../api/client'
import {error,lookup,typing,upload,type Directory,type Room,type Post,type Quote} from './core'
import {Modal} from './ui'
import {faces,Quoted} from './Message'
import {size} from './Files'

export type Draft={text:string;files:File[];request:string;reply?:Quote;poll?:string[]}
export const empty=():Draft=>({text:'',files:[],request:crypto.randomUUID()})
const allowed='.jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.rtf'
const emojis=[...faces,...'😀 😁 😅 🤣 😊 🙂 😍 😘 🥳 🤔 😐 😬 😔 😡 😱 🤝 👌 👏 💪 ✍️ 💬 📎 📄 📌 🗓️ ⏰ 💡 🎉 💯 ⚡️ ❗️ ❓ ❌ ✔️ 🟢 🔴'.split(' ')]
type Props={r:Room;d:Directory;draft:Draft;update:(draft:Draft)=>void;online:boolean;go:(n:number)=>void
  busy:boolean;setBusy:(b:boolean)=>void;sent:()=>void;register:(fn:(files:File[])=>void)=>void}
export function Writer({r,d,draft,update,busy,setBusy,online,sent,go,register}:Props){
  const [failed,fail]=useState('')
  const [progress,setProgress]=useState(0)
  const [popup,open]=useState('')
  const [options,change]=useState(['',''])
  const input=useRef<HTMLTextAreaElement>(null)
  const {person}=lookup(d)
  const mention=r.group?draft.text.match(/(?:^|\s)@([^@\n ]*)$/):null
  function focus(){input.current?.focus({preventScroll:true})}
  useLayoutEffect(()=>{
    if(!busy&&!document.querySelector('dialog[open]')&&(innerWidth>=768||draft.reply))focus()
  },[busy,draft.reply])
  useLayoutEffect(()=>{
    const el=input.current
    if(el){el.style.height='auto';el.style.height=Math.min(116,el.scrollHeight+2)+'px'}
  },[draft.text])
  function attach(incoming:File[]){
    if(busy||!incoming.length)return
    const files=[...draft.files,...incoming]
    if(files.length>10||files.some(f=>!f.size||f.size>52428800)){
      toast.error('Выберите до 10 непустых файлов по 50 МБ каждый');return
    }
    const bad=files.find(f=>!allowed.split(',').some(s=>f.name.toLowerCase().endsWith(s)))
    if(bad){toast.error('Не поддерживается '+bad.name+'. Выберите PDF, Word, Excel, RTF, JPG, PNG или WebP');return}
    update({...draft,files});focus()
  }
  useLayoutEffect(()=>{
    register(attach)
    function paste(e:ClipboardEvent){
      if(e.defaultPrevented||busy||document.querySelector('dialog[open]')||!e.clipboardData)return
      if(e.target instanceof HTMLElement&&e.target!==input.current&&e.target.closest('input,textarea,[contenteditable=true]'))return
      const data=e.clipboardData
      const files=Array.from(data.files||[])
      if(!files.length)for(const item of Array.from(data.items||[])){
        const file=item.kind==='file'&&item.getAsFile()
        if(file)files.push(file)
      }
      if(files.length){e.preventDefault();attach(files)}
      else if(data.types?.includes('Files')||data.getData?.('text/uri-list')?.startsWith('file:')){
        e.preventDefault();toast.error('Браузер не передал файл. Перетащите его в чат или выберите через скрепку.')
      }
    }
    document.addEventListener('paste',paste)
    return ()=>document.removeEventListener('paste',paste)
  })
  async function send(){
    if(!online||busy||(!draft.text.trim()&&!draft.files.length))return
    if(draft.poll&&!draft.text.trim()){toast.error('Напишите вопрос опроса');return}
    const payload=new FormData()
    payload.append('text',draft.text);payload.append('request_id',draft.request)
    if(draft.reply)payload.append('reply_to',draft.reply.id)
    if(draft.poll)payload.append('poll',JSON.stringify(draft.poll))
    if(r.group)payload.append('mentions',r.users.filter(id=>draft.text.includes('@'+person(id)?.name)).join(','))
    draft.files.forEach(f=>payload.append('files',f))
    setBusy(true);setProgress(0);fail('')
    try{
      await api.post('/team/rooms/'+r.id+'/messages',payload,{...upload,
        onUploadProgress:e=>setProgress(Math.round(100*(e.progress||0)))})
      sent()
    }catch(e){fail(draft.request);error(e)}finally{setBusy(false)}
  }
  function insert(s:string){
    const el=input.current
    const pos=el?.selectionStart??draft.text.length
    const value=draft.text.slice(0,pos)+s+draft.text.slice(el?.selectionEnd??pos)
    if(value.length>4000)return
    update({...draft,text:value});open('')
    requestAnimationFrame(()=>{focus();el?.setSelectionRange(pos+s.length,pos+s.length)})
  }
  return <div className="tm-writer">
    {draft.reply&&<div className="tm-line tm-replying">
      <Quoted q={draft.reply} d={d} go={()=>go(draft.reply!.seq)}/>
      <button className="tm-icon" aria-label="Отменить ответ" disabled={busy} onClick={()=>update({...draft,reply:undefined})}><X size={17}/></button>
    </div>}
    {draft.poll&&<button className="tm-tiny" disabled={busy} onClick={()=>update({...draft,poll:undefined})}>Опрос · {draft.poll.length} вариантов <X size={16}/></button>}
    {draft.files.length>0&&<div className="tm-tray">{draft.files.map((f,i)=>
      <button key={i} disabled={busy} aria-label={'Убрать '+f.name} onClick={()=>update({...draft,files:draft.files.filter((_,j)=>i!==j)})}>
        <FileText size={17}/><span>{f.name}<small>{size(f.size)}</small></span><X size={15}/>
      </button>)}</div>}
    {busy&&<div role="status" className="tm-writing">{draft.files.length?'Загрузка · '+progress+'%':'Отправляется…'}</div>}
    {failed===draft.request&&<button className="tm-soft" disabled={busy||!online} onClick={send}>Не отправлено · Повторить</button>}
    {mention&&<div className="tm-suggest">{r.users.filter(id=>id!==d.me&&person(id)?.name.toLowerCase().includes(mention[1].toLowerCase())).map(id=>
      <button key={id} onClick={()=>{update({...draft,text:draft.text.slice(0,draft.text.lastIndexOf('@'))+'@'+person(id)?.name+' '});focus()}}>{person(id)?.name}</button>)}</div>}
    {popup==='emoji'&&<div className="tm-emotes">{emojis.map(v=><button key={v} onClick={()=>insert(v)}>{v}</button>)}</div>}
    <div className="tm-line tm-send">
      <label className="tm-icon" title="Прикрепить до 10 файлов по 50 МБ · ⌘V / Ctrl+V"><Paperclip size={19}/><input aria-label="Прикрепить" disabled={busy} type="file" multiple accept={allowed}
        onChange={e=>{attach(Array.from(e.target.files||[]));e.target.value=''}}/></label>
      <label className="tm-icon tm-mobile"><Camera size={18}/><input aria-label="Камера" disabled={busy} type="file" accept="image/*" capture="environment"
        onChange={e=>{attach(Array.from(e.target.files||[]));e.target.value=''}}/></label>
      <button className="tm-tool" aria-label="Эмодзи" title="Эмодзи" disabled={busy} onClick={()=>open(popup==='emoji'?'':'emoji')}><Smile size={20}/></button>
      {r.group&&<button className="tm-tool tm-desktop" aria-label="Упомянуть" title="Упомянуть" disabled={busy} onClick={()=>insert(draft.text?' @':'@')}><AtSign size={19}/></button>}
      <textarea ref={input} onFocus={()=>{if(popup==='emoji')open('')}} placeholder={draft.poll?'Вопрос опроса…':'Сообщение…'} aria-label="Сообщение" disabled={busy} rows={1} maxLength={4000}
        value={draft.text} onChange={e=>{update({...draft,text:e.target.value});typing(r.id)}}
        onKeyDown={e=>{
          if(e.key==='Escape'){open('');update({...draft,reply:undefined})}
          if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!e.shiftKey&&innerWidth>=768){e.preventDefault();void send()}
        }}/>
      {r.group&&<button title="Создать опрос" aria-label="Создать опрос" className="tm-tool" disabled={busy} onClick={()=>{change(draft.poll||['','']);open('poll')}}><ChartNoAxesColumn size={20}/></button>}
      <button className="tm-primary" aria-label="Отправить" disabled={!online||busy||(!draft.text.trim()&&!draft.files.length)} onClick={send}><Send size={18}/></button>
    </div>
    {popup==='poll'&&<Modal title="Опрос" close={()=>open('')}>
      <textarea aria-label="Вопрос опроса" placeholder="Ваш вопрос" value={draft.text} maxLength={4000} onChange={e=>update({...draft,text:e.target.value})}/>
      {options.map((v,i)=><input key={i} value={v} placeholder={'Вариант '+(i+1)} maxLength={100} onChange={e=>change(options.map((x,j)=>i===j?e.target.value:x))}/>)}
      {options.length<10&&<button className="tm-soft" onClick={()=>change([...options,''])}>Добавить вариант</button>}
      <button className="tm-primary" onClick={()=>{
        const poll=options.map(s=>s.trim()).filter(Boolean)
        if(poll.length<2||new Set(poll.map(s=>s.toLowerCase())).size!==poll.length||!draft.text.trim()){
          toast.error('Введите вопрос и хотя бы два разных варианта');return
        }
        update({...draft,poll});open('')
      }}>Добавить к сообщению</button>
    </Modal>}
  </div>
}
