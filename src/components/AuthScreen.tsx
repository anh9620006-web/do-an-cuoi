import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, HeartPulse, LogIn, UserPlus, X } from 'lucide-react';
import { api } from '../api';
import type { Account } from '../types/monitor';
import policyDocument from '../assets/DIEU-KHOAN-VA-CHINH-SACH.md?raw';
import policyDocumentEnglish from '../assets/TERMS-AND-PRIVACY.en.md?raw';
import ForgotPasswordForm from './ForgotPasswordForm';
import { LanguageToggle, useLanguage } from '../i18n';

type AuthMode = 'login' | 'register';
type PolicySection = 'terms' | 'privacy';

// Màn hình đăng nhập và đăng ký tài khoản qua backend.
export default function AuthScreen({ onAuthenticated }: { onAuthenticated: (account: Account) => void }) {
  const { t, language } = useLanguage();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [activePolicy, setActivePolicy] = useState<PolicySection | null>(null);
  const [policyContent, setPolicyContent] = useState('');
  const [policyError, setPolicyError] = useState('');

  useEffect(() => {
    if (!activePolicy) return;
    const heading = language === 'en'
      ? activePolicy === 'terms' ? 'Terms of Service' : 'Privacy Policy'
      : activePolicy === 'terms' ? 'Điều khoản dịch vụ' : 'Chính sách bảo mật';

    try {
      setPolicyContent(extractPolicySection(language === 'en' ? policyDocumentEnglish : policyDocument, heading));
      setPolicyError('');
    } catch (reason) {
      setPolicyContent('');
      setPolicyError(reason instanceof Error ? reason.message : 'Không thể tải nội dung.');
    }
  }, [activePolicy, language]);

  useEffect(() => {
    if (!activePolicy) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setActivePolicy(null);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [activePolicy]);

  // Chuyển giữa biểu mẫu đăng nhập và đăng ký.
  function changeMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError('');
    setNotice('');
    setPassword('');
    setConfirmPassword('');
  }

  // Gửi thông tin đăng ký hoặc đăng nhập tới máy chủ.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    const normalizedUsername = username.trim();

    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(normalizedUsername)) {
      setError(t('Tên tài khoản cần từ 3–32 ký tự, chỉ gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.'));
      return;
    }
    if (mode === 'register' && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email.trim())) {
      setError(t('Vui lòng nhập địa chỉ email hợp lệ.'));
      return;
    }
    if (password.length < 6 || password.length > 128) {
      setError(t('Mật khẩu cần có từ 6 đến 128 ký tự.'));
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError(t('Mật khẩu xác nhận không khớp.'));
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        await api.register(normalizedUsername, password, email);
        setUsername('');
        setEmail('');
        setPassword('');
        setConfirmPassword('');
        setMode('login');
        setNotice(t('Tạo tài khoản thành công. Hãy đăng nhập bằng tài khoản vừa tạo.'));
      } else {
        const account = await api.login(normalizedUsername, password);
        onAuthenticated(account);
      }
    } catch (reason) {
      setError(reason instanceof Error ? t(reason.message) : t('Không thể kết nối máy chủ xác thực.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={tw('auth-page')}>
      <section className={tw('auth-card')} aria-labelledby="auth-title">
        <div className={tw('auth-brand')} style={{ display: 'grid', width: '100%', gridTemplateColumns: 'auto minmax(0, 1fr) auto' }}>
          <span className={tw('auth-brand-mark')}><HeartPulse size={23} /></span>
          <span><strong>Uptime Watch</strong><small>Website Reliability</small></span>
          <LanguageToggle />
        </div>
        <p className={tw('auth-eyebrow')}>{t('QUẢN LÝ TRANG WEB CỦA BẠN')}</p>
        <h1 id="auth-title">{t(showForgotPassword ? 'Quên mật khẩu' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản')}</h1>
        <p className={tw('auth-subtitle')}>{t(showForgotPassword ? 'Nhận mã xác nhận qua email và tạo mật khẩu mới.' : mode === 'login' ? 'Đăng nhập để tiếp tục theo dõi website của bạn.' : 'Tạo tài khoản để sử dụng dashboard.')}</p>

        {!showForgotPassword && <div className={tw('auth-tabs')} role="tablist" aria-label={t('Tài khoản')}>
          <button type="button" role="tab" aria-selected={mode === 'login'} className={tw(mode === 'login' ? 'auth-tab auth-tab-active' : 'auth-tab')} onClick={() => changeMode('login')}>
            {t('Đăng nhập')}
          </button>
          <button type="button" role="tab" aria-selected={mode === 'register'} className={tw(mode === 'register' ? 'auth-tab auth-tab-active' : 'auth-tab')} onClick={() => changeMode('register')}>
            {t('Đăng ký')}
          </button>
        </div>}

        {!showForgotPassword && error && <div className={tw('auth-error')} role="alert"><AlertTriangle size={15} />{error}</div>}
        {!showForgotPassword && notice && <div className={tw('auth-notice')} role="status">{notice}</div>}

        {showForgotPassword ? (
          <ForgotPasswordForm onBack={() => { setShowForgotPassword(false); setError(''); }} />
        ) : <form className={tw('auth-form')} onSubmit={submit} autoComplete="off">
          <label>
            {t('Tên tài khoản')}
            <input autoComplete="username" required maxLength={32} value={username} onChange={(event) => setUsername(event.target.value)} placeholder={t('Nhập tên tài khoản')} />
          </label>
          {mode === 'register' && (
            <label>
              {t('Email nhận thông báo')}
              <input autoComplete="email" required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t('Nhập email của bạn')} />
            </label>
          )}
          <label>
            {t('Mật khẩu')}
            <input autoComplete={mode === 'login' ? 'current-password' : 'off'} required type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('Nhập mật khẩu')} />
          </label>
          {mode === 'register' && (
            <label>
              {t('Xác nhận mật khẩu')}
              <input autoComplete="off" required type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder={t('Nhập lại mật khẩu')} />
            </label>
          )}
          <button className={tw('auth-submit')} type="submit" disabled={submitting}>
            {mode === 'login' ? <LogIn size={16} /> : <UserPlus size={16} />}
            {t(submitting ? 'Đang xử lý…' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản')}
          </button>
          {mode === 'login' && (
            <button type="button" className={tw('auth-forgot-link')} onClick={() => { setShowForgotPassword(true); setError(''); setNotice(''); }}>
              {t('Quên mật khẩu?')}
            </button>
          )}
        </form>}

        {!showForgotPassword && <p className={tw('auth-disclaimer')}>{t('Bằng việc đăng ký hoặc đăng nhập, bạn đồng ý với')} <a className={tw('auth-policy-link')} href="#terms" onClick={(event) => { event.preventDefault(); setActivePolicy('terms'); }}>{t('Điều khoản dịch vụ')}</a> {t('và')} <a className={tw('auth-policy-link')} href="#privacy" onClick={(event) => { event.preventDefault(); setActivePolicy('privacy'); }}>{t('Chính sách bảo mật')}</a>.</p>}
      </section>
      {activePolicy && (
        <div className={tw('policy-backdrop')} onMouseDown={(event) => event.target === event.currentTarget && setActivePolicy(null)}>
          <section className={tw('policy-dialog')} role="dialog" aria-modal="true" aria-labelledby="policy-title">
            <header className={tw('policy-heading')}>
              <h2 id="policy-title">{t(activePolicy === 'terms' ? 'Điều khoản dịch vụ' : 'Chính sách bảo mật')}</h2>
              <button type="button" className={tw('policy-close')} aria-label={t('Đóng')} onClick={() => setActivePolicy(null)}>
                <X size={18} />
              </button>
            </header>
            <div className={tw('policy-content')} aria-live="polite">
              {policyError ? <p role="alert">{t(policyError)}</p> :
                policyContent ? <div className={tw('policy-text')}>{policyContent}</div> :
                  <p>{t('Chưa có nội dung. Hãy điền phần này trong file')} <code>src/assets/DIEU-KHOAN-VA-CHINH-SACH.md</code>.</p>}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function extractPolicySection(document: string, heading: string): string {
  const lines = document.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) throw new Error(`Không tìm thấy mục "${heading}" trong file chính sách.`);
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line.trim()));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

function tw(classNames: string) {
  return classNames
    .split(/\s+/)
    .filter(Boolean)
    .map((className) => tailwindClasses[className] ?? className)
    .join(' ');
}

const tailwindClasses: Record<string, string> = {
  'auth-page': 'grid min-h-screen place-items-center bg-[#101827] px-4 py-8',
  'auth-card': 'w-full max-w-[420px] rounded-xl border border-[#2d3a4d] bg-[#1c293a] p-8 shadow-[0_24px_80px_#060b1480] max-[480px]:p-5',
  'auth-brand': 'mb-8 flex items-center gap-3 text-[#e6edf8] [&_strong]:block [&_strong]:text-[16px] [&_small]:text-[11px] [&_small]:text-[#a4b1c4]',
  'auth-brand-mark': 'grid size-10 place-items-center rounded-[11px] bg-[#0d9c8d] text-white',
  'auth-eyebrow': 'mb-2 font-mono text-[10px] tracking-[.08em] text-[#8fa1b7]',
  'auth-subtitle': 'mb-5 text-[12px] leading-[1.6] text-[#9caabe]',
  'auth-tabs': 'mb-5 grid grid-cols-2 rounded-lg border border-[#344257] bg-[#182435] p-1',
  'auth-tab': 'min-h-8 rounded-md border-0 bg-transparent px-2 text-[11px] text-[#9caabe]',
  'auth-tab-active': 'bg-[#2a394d] font-semibold text-[#e6edf8]',
  'auth-form': 'grid gap-4 [&_label]:grid [&_label]:gap-2 [&_label]:text-[11px] [&_label]:font-semibold [&_label]:text-[#c9d3e0] [&_input]:min-h-10 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-[#3a4b60] [&_input]:bg-[#121e2e] [&_input]:px-3 [&_input]:text-[12px] [&_input]:text-[#e7edf6] [&_input]:outline-none [&_input]:placeholder:text-[#78899e] [&_input:focus]:border-[#46a9df]',
  'auth-submit': 'mt-1 inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-0 bg-[#0f9f93] px-3 py-1.5 text-[10px] font-semibold text-white transition-colors hover:bg-[#11afa1]',
  'auth-error': 'mb-4 flex items-start gap-2 rounded-md border border-[#744047] bg-[#341f2a] px-3 py-2.5 text-[11px] leading-[1.5] text-[#ffc7ca]',
  'auth-notice': 'mb-4 rounded-md border border-[#286449] bg-[#1b342d] px-3 py-2.5 text-[11px] text-[#b4f1d0]',
  'auth-forgot-link': 'min-h-8 border-0 bg-transparent text-[10px] text-[#61a8ff] hover:text-[#9ccfff]',
  'auth-disclaimer': 'mb-0 mt-4 text-[10px] leading-[1.6] text-[#8292a7]',
  'auth-policy-link': 'font-semibold text-[#1677d2] no-underline hover:text-[#258be8]',
  'policy-backdrop': 'fixed inset-0 z-50 grid place-items-center bg-[#080d16b8] p-4 backdrop-blur-[4px]',
  'policy-dialog': 'flex max-h-[85vh] w-full max-w-[640px] flex-col overflow-hidden rounded-xl border border-[#344257] bg-[#1c293a] text-[#e6edf8] shadow-[0_24px_80px_#060b1480]',
  'policy-heading': 'flex shrink-0 items-center justify-between gap-4 border-b border-[#344257] px-5 py-4 [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold',
  'policy-close': 'grid size-8 shrink-0 place-items-center rounded-md border border-[#344257] bg-[#202d3f] text-[#a8b6c9] hover:text-white',
  'policy-content': 'overflow-y-auto px-5 py-4 text-[13px] leading-7 text-[#c9d3e0] [&_p]:m-0 [&_p]:whitespace-pre-wrap',
  'policy-text': 'whitespace-pre-wrap break-words',
};
