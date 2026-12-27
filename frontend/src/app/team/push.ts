import api from '../api/client'

const key='team-device'
type Registration={id:string;uid:string;silent:boolean;preview:boolean}
export function registered():Registration|null{
  try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}
}
export async function registerWorker(){
  if(!document.querySelector('link[rel="manifest"]')){
    for(const [rel,href] of [['manifest','/team.webmanifest'],['apple-touch-icon','/team-192.png']]){
      const link=document.createElement('link')
      link.rel=rel
      link.href=href
      document.head.appendChild(link)
    }
    const viewport=document.querySelector('meta[name="viewport"]')
    viewport?.setAttribute('content','width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content')
  }
  if(!('serviceWorker' in navigator)) return
  await navigator.serviceWorker.register('/team-sw.js',{updateViaCache:'none'})
  return navigator.serviceWorker.ready
}
export async function subscribe(uid:string,publicKey:string,preview:boolean,silent:boolean){
  if(!publicKey) throw Error('Сервер уведомлений ещё не настроен')
  if(!('PushManager' in window)||!('Notification' in window))throw Error('Установите ЛКП на домашний экран и откройте его оттуда')
  if(await Notification.requestPermission()!=='granted') throw Error('Разрешите уведомления в настройках устройства')
  const worker=await registerWorker()
  if(!worker)throw Error('Браузер не поддерживает уведомления')
  const old=registered()
  const id=old?.uid===uid?old.id:crypto.randomUUID()
  const sub=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey})
  const {endpoint,keys}=sub.toJSON()
  await api.put('/team/devices/'+id,{endpoint,...keys,preview,silent})
  localStorage.setItem(key,JSON.stringify({uid,id,preview,silent}))
  worker.active?.postMessage({type:'account',uid})
}
export async function unregister(){
  const old=registered()
  if(!old)return
  localStorage.removeItem(key)
  const worker=await navigator.serviceWorker?.getRegistration()
  worker?.active?.postMessage({type:'logout'})
  const subscription=await worker?.pushManager.getSubscription()
  await Promise.all([subscription?.unsubscribe(),api.delete('/team/devices/'+old.id,{timeout:4000})])
}
