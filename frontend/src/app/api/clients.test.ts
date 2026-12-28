import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock('./client', () => ({
  default: {
    get: mocks.get,
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

import { exportAdminClients, fetchAdminClients } from './clients';
import { fetchVerificationSummary } from './clientVerifications';

describe('фильтр «Кто готовит в суд» в запросах', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: { items: [], total: 0, page: 1, pages: 0, page_size: 20 } });
  });

  it('передаёт ответственного в список клиентов', async () => {
    await fetchAdminClients({ document_preparation_mode: 'uritech' });

    const params = mocks.get.mock.calls[0][1].params as URLSearchParams;
    expect(mocks.get.mock.calls[0][0]).toBe('/admin/clients');
    expect(params.get('document_preparation_mode')).toBe('uritech');
  });

  it('передаёт ответственного в выгрузку Excel', async () => {
    mocks.get.mockResolvedValue({ data: new Blob(['xlsx']) });

    await exportAdminClients({ document_preparation_mode: 'partner', status: 'documents_formation' });

    expect(mocks.get).toHaveBeenCalledWith(
      '/admin/clients/export',
      expect.objectContaining({
        responseType: 'blob',
        params: expect.objectContaining({
          document_preparation_mode: 'partner',
          status: 'documents_formation',
        }),
      }),
    );
  });

  it('передаёт ответственного в сводку проверки', async () => {
    mocks.get.mockResolvedValue({ data: { total: 1, checked: 0, unchecked: 1 } });

    await fetchVerificationSummary({ document_preparation_mode: 'uritech' });

    expect(mocks.get).toHaveBeenCalledWith('/admin/client-verifications/summary', {
      params: { document_preparation_mode: 'uritech' },
    });
  });
});
