import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {fireEvent,render,screen,waitFor,cleanup} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {MemoryRouter} from 'react-router'
import {type Directory,type Person,type Room,lookup} from './core'
import {DirectoryView} from './Directory'
import {ChatView,Composer} from './Chats'
import api from '../api/client'

vi.mock('../api/client',()=>({default:{get:vi.fn(),post:vi.fn(),put:vi.fn()}}))

const employees:Person[]=Array.from({length:26},(_,i)=>({
  id:String(i),name:i===1?'Семён Иванов':'Юрист '+i,active:i!==25,position:'Юрист',department:'u',
  manager:i?'0':null,head:i===0,avatar:false,presence:'normal',favourite:i===1,email:'u'+i+'@example.org',
  hours:null,bio:null,extension:null,phone:null,topics:i===1?['e']:[],manage_team:false
}))
const d:Directory={people:employees,departments:[{id:'u',name:'Право',lead:'0'}],
  topics:[{id:'e',name:'Публикации в ЕФРСБ',aliases:['Федресурс']}],manage:false,me:'0',super_admin:false,push_key:''}
const room:Room={id:'r',group:false,title:null,users:['0','1'],owner:null,period:'p',seq:0,unread:0,
  first:null,seen:0,peer_read:0,preview:'Начните переписку',updated:new Date().toISOString(),muted:false}
const reload=vi.fn()
function mount(view:React.ReactNode,path='/admin/team'){
  const qc=new QueryClient({defaultOptions:{queries:{retry:false}}})
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={qc}>{view}</QueryClientProvider></MemoryRouter>)
}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({data:[]})
  vi.mocked(api.put).mockResolvedValue({data:{}})
  HTMLDialogElement.prototype.showModal=vi.fn()
  HTMLDialogElement.prototype.close=vi.fn()
})
afterEach(()=>{cleanup();vi.restoreAllMocks()})

describe('Команда',()=>{
  it('uses the same normalized search for aliases and staff',()=>{
    const {matches}=lookup(d)
    expect(matches(employees[1],'  СЕМЕН    федресурс ')).toBe(true)
    expect(matches(employees[2],'федресурс')).toBe(false)
    expect(matches(employees[2],'право u2@')).toBe(true)
  })
  it('pages 20 active employees and opens a profile from a topic',()=>{
    mount(<DirectoryView d={d} reload={reload} group={vi.fn()}/>)
    expect(screen.getByText('Показано 20 из 25')).toBeTruthy()
    fireEvent.click(screen.getByText('Показать ещё'))
    expect(screen.getByText('Показано 25 из 25')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'федресурс'}})
    expect(screen.getByText('Найдено · 1')).toBeTruthy()
    expect(screen.getByText('u1@example.org')).toBeTruthy()
    expect(screen.queryByText('Редактировать')).toBeNull()
  })
  it('opens the structure and selects department members without creating a room',()=>{
    const group=vi.fn()
    mount(<DirectoryView d={d} reload={reload} group={group}/>,'/admin/team?view=org')
    fireEvent.click(screen.getByText('Создать группу'))
    expect(group.mock.calls[0][0]).toHaveLength(25)
    expect(api.post).not.toHaveBeenCalled()
  })
  it('counts the creator exactly once and requires confirmation',async()=>{
    vi.mocked(api.post).mockResolvedValue({data:{id:'r'}})
    mount(<Composer d={d} reload={reload} seed={{ids:['0','1','2'],name:'Отдел'}} close={vi.fn()}/>)
    expect(screen.getByText('Участники с вами · 3 из 50')).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Создать группу'))
    await waitFor(()=>expect(api.post).toHaveBeenCalledWith('/team/rooms',{users:['1','2'],title:'Отдел'}))
  })
  it('keeps the shared chat header, search and team actions available without a selected room',()=>{
    const compose=vi.fn(), preferences=vi.fn()
    mount(<ChatView d={d} drafts={new Map()} rooms={[room]} reload={reload}
      compose={compose} preferences={preferences}/>,'/admin/chat/team')
    const tabs=screen.getByRole('tablist')
    expect(tabs.closest('.ci-top')).toContainElement(screen.getByRole('searchbox'))
    expect(screen.getByRole('heading',{name:'Команда ЮРИТЕХ'}).closest('.ci-detail')).toBeTruthy()
    fireEvent.click(screen.getByRole('button',{name:'Новый чат'}))
    fireEvent.click(screen.getByRole('button',{name:'Создать диалог'}))
    fireEvent.click(screen.getByRole('button',{name:'Уведомления и статус'}))
    expect(compose).toHaveBeenCalledTimes(2)
    expect(preferences).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'несуществующее имя'}})
    expect(screen.getByText('Чаты не найдены')).toBeVisible()
    expect(api.put).not.toHaveBeenCalled()
  })
  it('keeps navigation in place while the directory loads',()=>{
    mount(<ChatView drafts={new Map()} reload={reload} compose={vi.fn()} preferences={vi.fn()}/>,'/admin/chat/team')
    expect(screen.getByRole('tab',{name:'Команда'})).toHaveAttribute('aria-selected','true')
    expect(screen.getByRole('button',{name:'Новый чат'})).toBeDisabled()
    expect(screen.getByRole('searchbox')).toBeVisible()
  })
  it('marks visible messages on returning to the open chat without reopening it',async()=>{
    const focus=vi.spyOn(document,'hasFocus').mockReturnValue(false)
    vi.mocked(api.get).mockResolvedValue({data:[{id:'p1',author:'1',seq:1,sent:'2026-12-27T07:17:00Z',body:'Ответ',files:[]}]})
    mount(<ChatView preferences={vi.fn()} d={d} drafts={new Map()} rooms={[{...room,seq:1,unread:1}]} reload={reload} compose={vi.fn()}/>,'/admin/chat/team?room=r')
    expect(await screen.findByText('Ответ')).toBeTruthy()
    expect(screen.queryByText('Команда ЮРИТЕХ')).toBeNull()
    expect(screen.getByText('27.12.2026, 10:17')).toBeVisible()
    expect(api.put).not.toHaveBeenCalled()
    const feed=document.querySelector('.tm-feed')!
    Object.defineProperty(feed,'scrollHeight',{value:500})
    focus.mockReturnValue(true)
    fireEvent.focus(window)
    await new Promise(resolve=>requestAnimationFrame(resolve))
    expect(api.put).not.toHaveBeenCalled()
    feed.scrollTop=500
    fireEvent.focusIn(screen.getByRole('textbox'))
    await waitFor(()=>expect(api.put).toHaveBeenCalledWith('/team/rooms/r/read?seq=1',undefined))
    expect(api.put).toHaveBeenCalledTimes(1)
  })
  it('retains the request ID and text after a network failure',async()=>{
    vi.mocked(api.post).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({data:{seq:1}})
    mount(<ChatView preferences={vi.fn()} d={d} drafts={new Map()} rooms={[room]} reload={reload} compose={vi.fn()}/>,'/admin/chat/team?room=r')
    const input=screen.getByRole('textbox')
    fireEvent.change(input,{target:{value:'Проверим публикацию'}})
    fireEvent.click(screen.getByLabelText('Отправить'))
    fireEvent.click(await screen.findByText(/Повторить/))
    await waitFor(()=>expect(input).toHaveValue(''))
    const payloads=vi.mocked(api.post).mock.calls.map(c=>c[1] as FormData)
    expect(payloads).toHaveLength(2)
    expect(payloads[0].get('request_id')).toEqual(payloads[1].get('request_id'))
    expect(payloads[0].get('text')).toBe('Проверим публикацию')
  })
})
