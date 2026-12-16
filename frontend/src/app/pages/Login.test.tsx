import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { hasActiveSessionFlag, useAuthStore, type AuthUser } from '../store/authStore';
import Login from './Login';

const post = vi.hoisted(() => {
  vi.stubEnv('VITE_YANDEX_CAPTCHA_CLIENT_KEY', 'test-site-key');
  return vi.fn();
});
vi.mock('../api/client', () => ({ default: { post } }));

const email = 'user@example.test';
const password = 'test-only-password';

function success(role: AuthUser['role']) {
  const user = { id: 'test-id', email, role, can_verify_clients: role === 'admin' };
  return { data: { access_token: 'test-token', user } };
}

function failure(code: string, status: number) {
  return { response: { status, data: { detail: { code } } } };
}

function renderPage(newsPath?: string) {
  const router = createMemoryRouter([
    { path: '/login', element: <Login /> },
    { path: '*', element: <div /> },
  ], { initialEntries: [{ pathname: '/login', state: { newsPath } }] });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

function openLogin() {
  fireEvent.click(screen.getByRole('button', { name: 'Войти в кабинет' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Вход в кабинет' }));
  return {
    dialog,
    login: dialog.getByLabelText('Почта или логин'),
    secret: dialog.getByLabelText('Пароль'),
    submit: dialog.getByRole('button', { name: 'Войти в кабинет' }),
  };
}

function fillLogin(identifier = email) {
  const form = openLogin();
  fireEvent.change(form.login, { target: { value: identifier } });
  fireEvent.change(form.secret, { target: { value: password } });
  return form;
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  post.mockReset();
  vi.unstubAllGlobals();
});
afterAll(() => vi.unstubAllEnvs());

describe('Единый вход в кабинет', () => {
  it('открывает пустую форму без выбора роли, демо и автоматической авторизации', () => {
    renderPage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/выберите кабинет|администратор|демо/i)).not.toBeInTheDocument();
    const { dialog, login, secret } = openLogin();
    expect(login).toHaveAttribute('name', 'identifier');
    expect(login).toHaveAttribute('type', 'text');
    expect(login).toHaveValue('');
    expect(secret).toHaveAttribute('name', 'password');
    expect(secret).toHaveValue('');
    expect(login).toHaveAttribute('autocomplete', 'username');
    expect(secret).toHaveAttribute('autocomplete', 'current-password');
    expect(secret).toHaveAttribute('type', 'password');
    expect(dialog.queryByText(/демо|тестов|одноразовый код/i)).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: /закрыть/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(hasActiveSessionFlag()).toBe(false);
  });

  it.each([
    ['Стать партнёром', '/register'],
    ['Стать агентом', '/become-agent'],
  ])('сохраняет переход «%s»', async (name, path) => {
    const router = renderPage();
    fireEvent.click(screen.getByRole('link', { name }));
    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(post).not.toHaveBeenCalled();
  });

  it('передаёт почту в форму восстановления пароля', async () => {
    const router = renderPage();
    const { dialog, login } = openLogin();
    fireEvent.change(login, { target: { value: email } });
    fireEvent.click(dialog.getByRole('link', { name: 'Забыли пароль?' }));
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname: '/forgot-password', state: { email } }));
    expect(post).not.toHaveBeenCalled();
  });

  it('после входа по ссылке из письма возвращает партнёра к новости', async () => {
    const news = '/dashboard/news/3a0a9061-e56a-4d62-98e0-33d25d35894a';
    const router = renderPage(news);
    post.mockResolvedValueOnce(success('partner'));
    fireEvent.click(fillLogin().submit);
    await waitFor(() => expect(router.state.location.pathname).toBe(news));
  });

  it.each([
    ['partner', '/dashboard', email],
    ['agent', '/agent', 'test-agent'],
    ['admin', '/admin', 'test-staff'],
    ['super_admin', '/admin', email],
  ] as const)('определяет маршрут %s → %s только по ответу сервера', async (role, path, identifier) => {
    const router = renderPage();
    const response = success(role);
    post.mockResolvedValueOnce(response);
    fireEvent.click(fillLogin(identifier).submit);
    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/auth/login', { identifier, password });
    expect(useAuthStore.getState()).toMatchObject({ user: response.data.user, accessToken: response.data.access_token });
    expect(hasActiveSessionFlag()).toBe(true);
  });

  it.each([
    ['INVALID_CREDENTIALS', 401, /неверн/i],
    ['PARTNER_PENDING', 403, /на проверке|одобрения/i],
    ['PARTNER_BLOCKED', 403, /заблокирован/i],
    ['ACCOUNT_LOCKED', 429, /слишком много|15 минут/i],
  ] as const)('при %s оставляет форму открытой без сессии', async (code, status, message) => {
    const router = renderPage();
    post.mockRejectedValueOnce(failure(code, status));
    const { dialog, submit } = fillLogin();
    fireEvent.click(submit);
    expect(await dialog.findByText(message)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(useAuthStore.getState().user).toBeNull();
    expect(hasActiveSessionFlag()).toBe(false);
    if (status === 401) {
      post.mockResolvedValueOnce(success('partner'));
      fireEvent.click(submit);
      await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
    }
  });

  it('блокирует повторную отправку и закрытие до получения ответа', async () => {
    let finish!: (response: ReturnType<typeof success>) => void;
    post.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const router = renderPage();
    const { dialog, submit } = fillLogin();
    fireEvent.click(submit);
    await waitFor(() => expect(submit).toBeDisabled());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeDisabled();
    fireEvent.click(submit);
    expect(post).toHaveBeenCalledTimes(1);
    finish(success('admin'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });

  it('по требованию сервера запрашивает капчу и не переиспользует отклонённый токен', async () => {
    const renderWidget = vi.fn<NonNullable<Window['smartCaptcha']>['render']>(() => 1);
    vi.stubGlobal('smartCaptcha', { render: renderWidget, destroy: vi.fn(), reset: vi.fn() });
    post.mockRejectedValueOnce(failure('CAPTCHA_REQUIRED', 400))
      .mockRejectedValueOnce(failure('CAPTCHA_INVALID', 400))
      .mockResolvedValueOnce(success('agent'));
    const router = renderPage();
    const { submit } = fillLogin();
    expect(renderWidget).not.toHaveBeenCalled();
    fireEvent.click(submit);
    for (const [index, token] of ['first-token', 'fresh-token'].entries()) {
      await waitFor(() => {
        expect(renderWidget.mock.calls.length).toBeGreaterThan(index);
        expect(submit).toBeDisabled();
      });
      const latest = renderWidget.mock.calls[renderWidget.mock.calls.length - 1];
      act(() => latest[1].callback!(token));
      expect(submit).toBeEnabled();
      fireEvent.click(submit);
      await waitFor(() => expect(post).toHaveBeenNthCalledWith(index + 2, '/auth/login', {
        identifier: email, password, captcha_token: token,
      }));
    }
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'));
  });
});
