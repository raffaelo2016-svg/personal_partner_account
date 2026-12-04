import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClientData } from '../api/clients';

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock('../hooks/useClients', () => ({
  useUpdateAdminClientCard: () => ({ mutate, isPending: false }),
}));

import AdminClientEditModal from './AdminClientEditModal';

afterEach(() => {
  cleanup();
  mutate.mockReset();
});

const client: ClientData = {
  id: 'client-1',
  partner_id: 'partner-1',
  partner_name: 'Тестовый партнёр',
  type: 'before_court',
  document_preparation_mode: 'uritech',
  document_generation_data: {},
  status: 'documents_collection',
  full_name: 'Иванов Иван Иванович',
  date_of_birth: '1990-05-17',
  passport_series: '1234',
  passport_number: '567890',
  passport_issue_date: '2010-06-01',
  passport_issued_by: 'ОВД Тестового района',
  registration_address: 'г. Тестовый, ул. Примерная, д. 1',
  inn: '310000000001',
  snils: '12345678900',
  phone: '+79001112233',
  email: 'client@example.com',
  region: 'Белгородская область',
  arbitrage_court: '[А08] Арбитражный суд Белгородской области',
  case_number: 'А08-1234/2026',
  court_procedure_date: null,
  court_fee_per_client: 1500000,
  bitrix_sync_status: 'synced',
  bitrix_sync_error_code: null,
  bitrix_contact_id: null,
  bitrix_deal_id: null,
  bitrix_sync_requested_at: null,
  bitrix_synced_at: null,
  verification: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('AdminClientEditModal', () => {
  it('показывает текущие данные клиента', () => {
    render(<AdminClientEditModal client={client} onClose={vi.fn()} />);

    expect(screen.getByLabelText(/ФИО/)).toHaveValue('Иванов Иван Иванович');
    expect(screen.getByLabelText('Телефон')).toHaveValue('+79001112233');
    expect(screen.getByLabelText('Серия паспорта')).toHaveValue('1234');
    expect(screen.getByLabelText('СНИЛС')).toHaveValue('123-456-789 00');
    expect(screen.getByLabelText('Номер дела')).toHaveValue('А08-1234/2026');
  });

  it('сохраняет исправленные данные через отдельный маршрут', () => {
    const onClose = vi.fn();
    render(<AdminClientEditModal client={client} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText(/ФИО/), {
      target: { value: 'Петров Пётр Петрович' },
    });
    fireEvent.change(screen.getByLabelText('Телефон'), {
      target: { value: '+7 (900) 555-44-33' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(mutate).toHaveBeenCalledTimes(1);
    const [variables] = mutate.mock.calls[0];
    expect(variables.id).toBe('client-1');
    expect(variables.data).toMatchObject({
      full_name: 'Петров Пётр Петрович',
      phone: '+79005554433',
      email: 'client@example.com',
      passport_series: '1234',
      inn: '310000000001',
      type: 'before_court',
      document_preparation_mode: 'uritech',
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('не отправляет пустое ФИО', () => {
    render(<AdminClientEditModal client={client} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/ФИО/), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText('Обязательное поле')).toBeInTheDocument();
  });
});
