import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { YearCard, type YearData } from './PartnerYear';

const empty: YearData = {
  user_id: 'a', today: '2026-12-30', name: 'Людмила', has_history: false,
  first_month: null, transfers: 0, regions: null, started: 0, finished: 0, peak_month: null, peak_count: null,
};
const active = { ...empty, transfers: 8, regions: 3, first_month: 10, has_history: true };
function show(data: YearData, news = false) {
  return render(<MemoryRouter><YearCard data={data} news={news}/></MemoryRouter>);
}

afterEach(() => { cleanup(); localStorage.clear(); });
describe('Итоги партнёра', () => {
  it('без дел только чат, скрытие отдельно для каждого аккаунта', () => {
    const first = show(empty);
    expect(screen.getByRole('link', {name:'Написать в чат'})).toHaveAttribute('href','/dashboard/chat');
    expect(screen.getByText(/взяться за первое дело/)).toBeVisible();
    expect(screen.queryByText('Посмотреть итоги')).toBeNull();
    fireEvent.click(screen.getByLabelText('Скрыть поздравление'));
    first.unmount();
    expect(show(empty).container).toBeEmptyDOMElement();
    show({...empty,user_id:'b',has_history:true,name:null});
    expect(screen.getByText(/Дорогие партнёры/)).toBeVisible();
    expect(screen.queryByText(/взяться за первое дело/)).toBeNull();
  });
  it('обращается к команде компании в баннере и итогах', () => {
    const company = 'ООО «ЮРИТЕХ»';
    const first = show({...active, company});
    const title = 'Команда ООО «ЮРИТЕХ», спасибо за доверие!';
    expect(screen.getByRole('heading')).toHaveTextContent(title);
    expect(screen.getByText(/Желаем вам счастливого Нового года!/)).toBeVisible();
    fireEvent.click(screen.getByText('Посмотреть итоги'));
    expect(screen.getByRole('dialog')).toHaveTextContent(title);
    first.unmount();
    show({...empty, company});
    expect(screen.getByRole('heading')).toHaveTextContent('Команда ООО «ЮРИТЕХ», спасибо, что вы с нами!');
    expect(screen.getByRole('link', {name:'Написать в чат'})).toBeVisible();
    expect(screen.queryByText('Посмотреть итоги')).toBeNull();
  });
  it('сохраняет персональное обращение по имени', () => {
    show(active);
    expect(screen.getByRole('heading')).toHaveTextContent('Людмила, спасибо за доверие!');
  });
  it('открывает только ненулевые показатели и персональную историю', () => {
    show(active);
    fireEvent.click(screen.getByText('Посмотреть итоги'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('В октябре вы передали нам первого клиента');
    expect(dialog).toHaveTextContent('региона России');
    expect(dialog).not.toHaveTextContent('завершено');
    fireEvent.click(screen.getByText('Вернуться в кабинет'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('смена поздравления и сроки архива по дате сервера', () => {
    show({...active,today:'2027-01-01',transfers:1,regions:1});
    expect(screen.getByText('С Новым 2027 годом!')).toBeVisible();
    expect(screen.getByText(/передали нам 1 клиента/)).toBeVisible();
    expect(show({...active,today:'2027-01-16'}).container).toBeEmptyDOMElement();
    show({...active,today:'2027-01-31'},true);
    expect(screen.getByText('Ваши итоги 2026 года')).toBeVisible();
    expect(show({...active,today:'2027-02-01'},true).container).toBeEmptyDOMElement();
    expect(show(empty,true).container).toBeEmptyDOMElement();
  });
});
