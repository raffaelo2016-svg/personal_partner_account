import {useState} from 'react'
import {ChevronLeft,ChevronRight,Download,FileText,ZoomIn,ZoomOut} from 'lucide-react'
import {Modal,useBlob} from './ui'
import {error,type FileInfo,type Post} from './core'
import api from '../api/client'

export const size=(n:number)=>n<1048576?Math.ceil(n/1024)+' КБ':(n/1048576).toFixed(1)+' МБ'
export const image=(f:FileInfo)=>f.mime.startsWith('image/')
export async function download(path:string,name:string){
  try{
    const res=await api.get('/team'+path,{responseType:'blob'})
    const a=document.createElement('a')
    a.href=URL.createObjectURL(res.data);a.download=name;a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }catch(e){error(e)}
}
function Viewer({items,initial,close}:{items:FileInfo[];initial:FileInfo;close:()=>void}){
  const [current,set]=useState(initial)
  const [zoom,scale]=useState(1)
  const url=useBlob('/files/'+current.id,true)
  const i=items.findIndex(f=>f.id===current.id)
  function move(step:number){scale(1);set(items[(i+step+items.length)%items.length])}
  return <Modal styleName="tm-viewer" title={current.name} close={close}>
    <div className="tm-preview">
      {!url?<button className="tm-soft" onClick={()=>download('/files/'+current.id,current.name)}>Скачать оригинал</button>:
        image(current)?<img alt={current.name} src={url} style={{width:zoom*100+'%'}}/>:
        <a className="tm-soft" href={url} target="_blank" rel="noopener noreferrer"><FileText size={20}/>Открыть PDF в новой вкладке</a>}
    </div>
    <div className="tm-line">
      {image(current)&&<>
        {items.length>1&&<><button className="tm-icon" aria-label="Предыдущее фото" onClick={()=>move(-1)}><ChevronLeft/></button>
          {i+1}/{items.length}<button className="tm-icon" aria-label="Следующее фото" onClick={()=>move(1)}><ChevronRight/></button></>}
        <button className="tm-icon" aria-label="Уменьшить" disabled={zoom<=1} onClick={()=>scale(zoom-.5)}><ZoomOut/></button>
        <button className="tm-icon" aria-label="Увеличить" disabled={zoom>=4} onClick={()=>scale(zoom+.5)}><ZoomIn/></button>
      </>}
      <button className="tm-icon" aria-label="Скачать оригинал" onClick={()=>download('/files/'+current.id,current.name)}><Download/></button>
    </div>
  </Modal>
}
function Attachment({f,view}:{f:FileInfo;view:()=>void}){
  const path='/files/'+f.id
  const src=useBlob(path,image(f))
  const save=()=>download(path,f.name)
  const preview=image(f)||f.mime==='application/pdf'
  return <div className="tm-att">
    <button className="tm-file" onClick={preview?view:save}>
      {src?<img alt="" src={src}/>:<FileText size={19}/>}
      <span>{f.name}<small>{size(f.size)}</small></span>
    </button>
    <button title="Скачать" aria-label={'Скачать '+f.name} onClick={save}><Download size={17}/></button>
  </div>
}
export function Files({post,photos}:{post:Post;photos:FileInfo[]}){
  const [open,set]=useState<FileInfo>()
  return <>
    {post.files.map(f=><Attachment key={f.id} f={f} view={()=>set(f)}/>)}
    {post.files.length>1&&<button className="tm-tiny" onClick={()=>download('/rooms/'+post.room+'/archive/'+post.id,'Документы.zip')}><Download size={14}/> Скачать всё в ZIP</button>}
    {open&&<Viewer initial={open} items={photos} close={()=>set(undefined)}/>}
  </>
}
