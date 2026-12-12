import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import * as Dialog from '@radix-ui/react-dialog';
import type { AxiosError } from 'axios';
import {
  ArrowRight, ArrowUpRight, AudioLines, Eye, EyeOff, Lock, Mail, MessageCircleMore,
  Pause, Play, X,
} from 'lucide-react';
import SmartCaptcha, { CAPTCHA_ENABLED } from '@/app/components/SmartCaptcha';
import { useLogin } from '@/app/hooks/useAuth';
import { useLoginScene } from './login/useLoginScene';
import styles from './login/Login.module.css';

function Brand() {
  return (
    <div className={styles.brand}>
      <span className={styles.wordmark} role="img" aria-label="ЮРИТЕХ®" />
      <span className={styles.mark}><span>Участник<br />Сколково</span></span>
    </div>
  );
}

function errorCode(error: Error) {
  const { response } = error as AxiosError<{ detail?: { code?: string } | string; code?: string }>;
  const detail = response?.data?.detail;
  const code = (typeof detail === 'object' && detail?.code) || response?.data?.code || response?.headers?.code;
  return typeof code === 'string' ? code : '';
}

function errorMessage(error: Error) {
  switch (errorCode(error)) {
    case 'PARTNER_PENDING':
      return 'Ваш аккаунт находится на проверке. Дождитесь подтверждения администратором.';
    case 'PARTNER_BLOCKED':
      return 'Ваш аккаунт заблокирован. Обратитесь к администратору.';
    case 'ACCOUNT_LOCKED':
      return 'Слишком много неудачных попыток. Повторите через 15 минут.';
    case 'RATE_LIMITED':
      return 'Слишком много запросов. Попробуйте войти позже.';
    case 'CAPTCHA_REQUIRED':
      return 'Подтвердите, что вы не робот, и войдите снова.';
    case 'CAPTCHA_INVALID':
      return 'Капча не прошла проверку. Попробуйте ещё раз.';
    default: {
      const status = (error as AxiosError).response?.status;
      return !status || status >= 500
        ? 'Не удалось связаться с сервером. Попробуйте ещё раз.'
        : 'Неверный логин или пароль. Проверьте данные и попробуйте снова.';
    }
  }
}

function LoginForm({ login }: { login: ReturnType<typeof useLogin> }) {
  const [identifier, setIdentifier] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const captchaRequired = captchaKey > 0;
  const disabled = login.isPending || (captchaRequired && !captchaToken);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    // Read the actual fields so passwords filled by the browser are submitted too.
    const form = new FormData(event.currentTarget);
    login.mutate({
      identifier: String(form.get('identifier')),
      password: String(form.get('password')),
      captcha_token: captchaRequired ? captchaToken : undefined,
    }, {
      onError(error) {
        const code = errorCode(error);
        if (CAPTCHA_ENABLED && (captchaRequired || code === 'CAPTCHA_REQUIRED' || code === 'CAPTCHA_INVALID')) {
          setCaptchaToken('');
          setCaptchaKey(key => key + 1);
        }
      },
    });
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <div>
        <label htmlFor="login-identifier">Почта или логин</label>
        <div className={styles.input}>
          <Mail size={19} aria-hidden />
          <input
            id="login-identifier" type="text" name="identifier" required autoComplete="username"
            autoCapitalize="none" spellCheck={false} placeholder="Email или логин"
            onChange={event => setIdentifier(event.target.value)}
          />
        </div>
      </div>
      <div>
        <label htmlFor="login-password">Пароль</label>
        <div className={styles.input}>
          <Lock size={19} aria-hidden />
          <input
            id="login-password" type={showPassword ? 'text' : 'password'} name="password"
            required autoComplete="current-password" placeholder="Введите пароль"
          />
          <button
            type="button" aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
            onClick={() => setShowPassword(value => !value)}
          >
            {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
        </div>
      </div>
      <Link
        className={styles.forgot} to="/forgot-password" state={{ email: identifier }}
        aria-disabled={login.isPending} onClick={event => { if (login.isPending) event.preventDefault(); }}
      >
        Забыли пароль?
      </Link>
      {login.isError && <p className={styles.error} role="alert">{errorMessage(login.error)}</p>}
      {captchaRequired && <SmartCaptcha key={captchaKey} onToken={setCaptchaToken} />}
      <button type="submit" className={styles.primary} disabled={disabled}>
        {login.isPending ? 'Вход…' : 'Войти в кабинет'}
        {!login.isPending && <ArrowRight size={20} aria-hidden />}
      </button>
    </form>
  );
}

export default function Login() {
  const login = useLogin();
  const [open, setOpen] = useState(false);

  function changeOpen(next: boolean) {
    if (login.isPending) return;
    if (!next) login.reset();
    setOpen(next);
  }

  const { canvasRef, paused, toggleMotion, soundOn, toggleSound } = useLoginScene(open);

  return (
    // SmartCaptcha can mount a challenge outside the dialog. Only make the landing inert.
    <Dialog.Root open={open} onOpenChange={changeOpen} modal={false}>
      <div className={styles.landing} ref={node => { if (node) node.inert = open; }} aria-hidden={open}>
        <div className={styles.scene} aria-hidden>
          <canvas ref={canvasRef} />
        </div>
        <header className={styles.header}>
          <Brand />
          <nav className={styles.links} aria-label="Регистрация">
            <Link to="/register">Стать партнёром <ArrowUpRight size={16} aria-hidden /></Link>
            <Link to="/become-agent">Стать агентом <ArrowUpRight size={16} aria-hidden /></Link>
          </nav>
        </header>
        <main className={styles.pitch}>
          <h1>Личный <span>кабинет</span></h1>
          <p>
            Здесь партнёры передают клиентов в ЮРИТЕХ,<br /> а агенты отслеживают свои выплаты.
          </p>
          <Dialog.Trigger asChild>
            <button type="button" className={styles.primary}>
              Войти в кабинет <ArrowRight size={21} aria-hidden />
            </button>
          </Dialog.Trigger>
        </main>
        <footer className={styles.footer}>
          <button type="button" onClick={toggleMotion} aria-label={paused ? 'Включить анимацию' : 'Остановить анимацию'}>
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </button>
          <button type="button" onClick={toggleSound} aria-label="Звук" aria-pressed={soundOn}>
            <AudioLines size={19} />
          </button>
          <a href="mailto:support@uritech.ru"><MessageCircleMore size={18} aria-hidden /> Помощь</a>
        </footer>
      </div>
      <Dialog.Portal>
        <div className={styles.overlay} onClick={event => {
          if (event.target === event.currentTarget) changeOpen(false);
        }}>
          <Dialog.Content
            className={styles.dialog} aria-modal="true" aria-describedby={undefined}
            onInteractOutside={event => event.preventDefault()}
          >
            <Brand />
            <Dialog.Title>Вход в кабинет</Dialog.Title>
            <LoginForm login={login} />
            <Dialog.Close type="button" className={styles.close} aria-label="Закрыть" disabled={login.isPending}>
              <X size={22} />
            </Dialog.Close>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
