// Deliberately no fetch handler. Never cache API responses, files or conversation text.
const storage='team-installation-v1'
const identity='/__team_owner'
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('message',event=>event.waitUntil((async()=>{
  const cache=await caches.open(storage)
  if(event.data.type==='account')await cache.put(identity,new Response(event.data.uid))
  if(event.data.type==='logout'){
    await caches.delete(storage)
    for(const item of await self.registration.getNotifications())item.close()
  }
})()))
self.addEventListener('push',event=>event.waitUntil((async()=>{
  const p=event.data.json()
  const cache=await caches.open(storage)
  const key='/__team_event/'+encodeURIComponent(p.event)
  if(!p.user||await (await cache.match(identity))?.text()!==p.user||await cache.match(key))return
  const path=p.person?'/admin/chat/clients?person='+encodeURIComponent(p.person):'/admin/chat/team?room='+encodeURIComponent(p.room)+'&seq='+Number(p.seq)
  await self.registration.showNotification('ЮРИТЕХ',{
    body:p.body||'Новое сообщение',silent:!!p.silent,tag:p.event,icon:'/team-192.png',
    data:{path,user:p.user}
  })
  await cache.put(key,new Response('1'))
  const recent=await cache.keys()
  if(recent.length>150)await cache.delete(recent.find(k=>k.url.includes('/__team_event/')))
})()))
self.addEventListener('notificationclick',event=>event.waitUntil((async()=>{
  event.notification.close()
  const {path,user}=event.notification.data
  const cache=await caches.open(storage)
  if(await (await cache.match(identity))?.text()!==user||!(path.startsWith('/admin/chat/team?')||path.startsWith('/admin/chat/clients?person=')))return
  const url=new URL(path,self.location.origin)
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  const existing=windows.find(w=>new URL(w.url).pathname.startsWith('/admin/'))
  if(existing){
    await existing.focus()
    existing.postMessage({type:'team-open',path,user})
  }else await self.clients.openWindow(url.href)
})()))
