import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { useAuthStore } from '../store/authStore';
import ClientChats from './ClientChats';

const api=vi.hoisted(()=>({get:vi.fn(),post:vi.fn(),put:vi.fn()}));
vi.mock('../api/client',()=>({default:api}));
vi.mock('../team/core',()=>({useRooms:()=>({data:[{unread:1}]})}));

const anna={id:'a',name:'Анна Иванова',owner_id:'one',owner:'Мария',partner:'Вектор',partner_id:'v',
  client_id:'case-a',case_number:'А00-234',preview:'Вопрос',sent:'2026-12-12T12:00:00Z',unread:1,staff:false};
const boris={...anna,id:'b',name:'Борис Петров',owner:'Дмитрий',owner_id:'two',partner_id:'k',partner:'Центр',
  case_number:'А00-123',client_id:'case-b',preview:'Ответ',unread:0,staff:true};
const base='/admin/client-chats';
function open(path=''){
  const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/admin/chat/clients'+path]}>
    <ClientChats/>
  </MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{
  useAuthStore.setState({user:{role:'admin',id:'me',email:'test@example.org'}});
  api.get.mockImplementation(async(url:string)=>{
    if(url===base)return {data:[anna,boris]};
    if(url===base+'/counts')return {data:{clients:1}};
    return {data:{earlier:false,items:[{id:'entry',staff:false,text:'Текст обращения',kind:'message',when:anna.sent}]}};
  });
  api.put.mockResolvedValue({});
  api.post.mockResolvedValue({});
});
afterEach(()=>{cleanup();vi.clearAllMocks();useAuthStore.setState({user:null});});

it('marks only the clients tab as coming soon and keeps its unread count',async()=>{
  open();
  await screen.findByText(anna.name);
  const clients=screen.getByRole('tab',{name:'Клиенты'});
  expect(clients).toContainElement(screen.getByText('Скоро'));
  expect(clients.querySelector('.ci-counter')).toHaveTextContent('1');
  expect(clients).toHaveAttribute('href','/admin/chat/clients');
});

it('keeps the mobile list unread, accepts a case number and isolates drafts between recipients',async()=>{
  open();
  await screen.findByText(anna.name);
  expect(api.put).not.toHaveBeenCalled();
  expect(screen.getAllByRole('tab').map(t=>t.getAttribute('aria-label'))).toEqual(['Партнёры','Клиенты','Команда','Задачи']);
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'А00-234'}});
  expect(screen.queryByText(boris.name)).toBeNull();
  fireEvent.click(screen.getByText(anna.name));
  await screen.findByText('Текст обращения');
  expect(screen.getByText('12.12.2026, 15:00')).toBeVisible();
  expect(api.put).toHaveBeenCalledWith(base+'/a/read/entry');
  expect(screen.getByRole('link',{name:'Карточка дела'})).toHaveAttribute('href','/admin/clients/case-a');
  fireEvent.change(screen.getByLabelText('Сообщение'),{target:{value:'Черновик'}});
  fireEvent.click(screen.getByText('К списку чатов'));
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:''}});
  fireEvent.click(screen.getByText(boris.name));
  await screen.findByText('Текст обращения');
  expect(screen.getByLabelText('Сообщение')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Сообщение'),{target:{value:'Добрый день'}});
  fireEvent.click(screen.getByLabelText('Отправить'));
  await waitFor(()=>expect(api.post).toHaveBeenCalledWith('/admin/individuals/b/actions',
    expect.objectContaining({text:'Добрый день',action:'message'})));
});

it('filters by actual partner, employee and last sender even after reading',async()=>{
  open('?partner=v');
  await screen.findByText(anna.name);
  expect(screen.queryByText(boris.name)).toBeNull();
  fireEvent.change(screen.getByLabelText('Партнёр'),{target:{value:''}});
  fireEvent.change(screen.getByLabelText('Ответственный'),{target:{value:'two'}});
  expect(screen.queryByText(anna.name)).toBeNull();
  fireEvent.click(screen.getByText('Все'));
  fireEvent.click(screen.getByText(/Без ответа/));
  expect(screen.queryByText(boris.name)).toBeNull();
  fireEvent.click(screen.getByText(anna.name));
  await screen.findByText('Текст обращения');
  expect(screen.getByText('Без ответа · 1')).toBeVisible();
});

it('never opens another person when a deep link becomes inaccessible',async()=>{
  open('?person=revoked');
  await screen.findByText('Чат недоступен');
  expect(api.put).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Сообщение')).toBeNull();
});
