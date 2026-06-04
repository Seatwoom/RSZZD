import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { LoginFormSchema } from '../schemas/forms.js';
import { generateMEK, generateAuthProof } from '../crypto/kdf.js';
import { Eye, Shield, Edit3, User, Check, X, Smartphone } from 'lucide-react';
import { useAuth } from '../store/auth.js';

const QUICK_USERS = [
  {
    email: 'admin@argus.io',
    password: 'password123',
    role: 'ADMIN',
    label: 'Administrator',
    desc: 'Повний контроль: кластер, аудит, користувачі',
    icon: <Shield size={16} className="text-red-400" />,
    color: 'border-red-500/20 hover:border-red-500/40',
  },
  {
    email: 'editor@argus.io',
    password: 'password123',
    role: 'EDITOR',
    label: 'Data Editor',
    desc: 'Завантаження та управління власними файлами',
    icon: <Edit3 size={16} className="text-blue-400" />,
    color: 'border-blue-500/20 hover:border-blue-500/40',
  },
  {
    email: 'viewer@argus.io',
    password: 'password123',
    role: 'VIEWER',
    label: 'Viewer',
    desc: 'Перегляд і скачування (без запису)',
    icon: <User size={16} className="text-green-400" />,
    color: 'border-green-500/20 hover:border-green-500/40',
  },
];

const PERMISSIONS = [
  { action: 'Завантаження файлів', admin: true,  editor: true,  viewer: false },
  { action: 'Скачування файлів',   admin: true,  editor: true,  viewer: true  },
  { action: 'Видалення файлів',    admin: true,  editor: true,  viewer: false },
  { action: 'Всі файли кластера',  admin: true,  editor: false, viewer: false },
  { action: 'Cluster Dashboard',   admin: true,  editor: false, viewer: false },
  { action: 'Jobs Inspector',      admin: true,  editor: false, viewer: false },
  { action: 'Audit Log',           admin: true,  editor: false, viewer: false },
  { action: 'Управління юзерами',  admin: true,  editor: false, viewer: false },
];

const OAUTH_ERRORS: Record<string, string> = {
  oauth_admin_blocked: 'OAuth-вхід заборонено для ADMIN-акаунтів. Використовуйте пароль.',
  oauth_denied:        'Авторизацію скасовано.',
  oauth_failed:        'Помилка OAuth-авторизації. Спробуйте ще раз.',
};

type OAuthProviders = { google: boolean; github: boolean };

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const setSession = useAuth(s => s.setSession);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [oauthProviders, setOauthProviders] = useState<OAuthProviders>({ google: false, github: false });
  // TOTP step
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaToken, setMfaToken] = useState('');
  const [pendingMek, setPendingMek] = useState<Uint8Array<ArrayBuffer> | null>(null);
  const [totpCode, setTotpCode] = useState('');

  useEffect(() => {
    const code = searchParams.get('error');
    if (code && OAUTH_ERRORS[code]) setError(OAUTH_ERRORS[code]);
  }, [searchParams]);

  useEffect(() => {
    fetch('/api/v1/auth/oauth/providers')
      .then(r => r.json())
      .then((d: OAuthProviders) => setOauthProviders(d))
      .catch(() => {});
  }, []);

  const { register, handleSubmit, setValue, formState: { errors } } = useForm({
    resolver: zodResolver(LoginFormSchema)
  });

  const handleQuickLogin = (user: typeof QUICK_USERS[0]) => {
    setValue('email', user.email);
    setValue('password', user.password);
    void onSubmit({ email: user.email, password: user.password });
  };

  const onSubmit = async (data: any) => {
    setLoading(true);
    setError(null);
    setProgress(10);
    try {
      const initRes = await fetch('/api/v1/auth/login-init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: data.email })
      });
      const initData = await initRes.json();
      if (!initRes.ok) throw new Error(initData.error?.message || 'Init failed');

      setProgress(40);
      const mek = await generateMEK(data.password, initData.salt, initData.argon2Params);
      setProgress(80);

      const authProof = await generateAuthProof(mek);

      const loginRes = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: data.email, authProof })
      });

      const loginData = await loginRes.json();
      if (!loginRes.ok) throw new Error(loginData.error?.message || 'Login failed');

      // Якщо сервер вимагає TOTP — показуємо крок 2FA
      if (loginData.mfaRequired) {
        setPendingMek(mek);
        setMfaToken(loginData.mfaToken);
        setMfaStep(true);
        setProgress(0);
        return;
      }

      setSession(loginData.accessToken, mek);
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
      setProgress(0);
    }
  };

  const submitTotp = async () => {
    if (totpCode.length !== 6) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/v1/auth/login/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaToken, totpCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Невірний код');
      setSession(data.accessToken, pendingMek);
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // ── TOTP step overlay ──
  if (mfaStep) {
    return (
      <div className="min-h-screen bg-[#0A0E14] flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-[#0F1419] border border-[#1F2937] rounded-xl p-7">
          <div className="flex items-center gap-3 mb-5">
            <Smartphone size={20} className="text-[#FFB300]" />
            <h2 className="text-base font-semibold text-white">Двофакторна автентифікація</h2>
          </div>
          <p className="text-xs text-gray-500 mb-5">
            Відкрийте Google Authenticator і введіть 6-значний код для ARGUS
          </p>
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg mb-4 text-sm">{error}</div>
          )}
          <input
            value={totpCode}
            onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            autoFocus
            className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-3 text-white text-center text-2xl font-mono tracking-widest focus:border-[#FFB300] outline-none mb-4"
          />
          <button
            onClick={() => void submitTotp()}
            disabled={totpCode.length !== 6 || loading}
            className="w-full bg-[#FFB300] hover:bg-yellow-500 text-black font-bold py-2.5 rounded-lg transition-colors disabled:opacity-40 text-sm"
          >
            {loading ? 'Перевірка…' : 'Підтвердити'}
          </button>
          <button
            onClick={() => { setMfaStep(false); setTotpCode(''); setError(null); }}
            className="w-full mt-3 text-xs text-gray-500 hover:text-gray-300 transition-colors"
          >
            Назад до входу
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0E14] text-[#E5E7EB] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* Col 1: Login form */}
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-7">
          <div className="flex justify-center mb-5">
            <div className="w-12 h-12 rounded-full bg-[#FFB300]/10 border border-[#FFB300]/30 flex items-center justify-center">
              <Eye size={22} className="text-[#FFB300]" />
            </div>
          </div>
          <h1 className="text-xl font-bold text-center mb-1 text-[#FFB300]">ARGUS</h1>
          <p className="text-xs text-gray-500 text-center mb-6">Zero-Knowledge Encrypted Storage</p>

          {error && (
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg mb-4 text-sm">{error}</div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Email</label>
              <input
                {...register('email')}
                className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg p-2.5 focus:border-[#FFB300] outline-none text-white text-sm transition-colors"
                placeholder="user@example.com"
              />
              {errors.email && <p className="text-red-400 text-xs mt-1">{errors.email.message as string}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Password</label>
              <input
                type="password"
                {...register('password')}
                className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg p-2.5 focus:border-[#FFB300] outline-none text-white text-sm transition-colors"
                placeholder="••••••••"
              />
              {errors.password && <p className="text-red-400 text-xs mt-1">{errors.password.message as string}</p>}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#FFB300] hover:bg-yellow-500 text-black font-bold py-2.5 rounded-lg transition-colors disabled:opacity-50 text-sm"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block w-3 h-3 border-2 border-black/30 border-t-black rounded-full animate-spin" />
                  Argon2id… {progress}%
                </span>
              ) : 'Sign In'}
            </button>
          </form>

          <div className="flex items-center gap-3 my-5">
            <hr className="flex-1 border-[#1F2937]" />
            <span className="text-xs text-gray-600">or</span>
            <hr className="flex-1 border-[#1F2937]" />
          </div>

          {/* OAuth buttons */}
          <div className="space-y-2">
            {oauthProviders.google ? (
              <a
                href="/api/v1/auth/oauth/google"
                className="w-full flex items-center justify-center gap-2.5 py-2.5 border border-[#1F2937] hover:border-gray-500 rounded-lg text-sm text-gray-300 hover:text-white transition-colors"
              >
                <svg width="16" height="16" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
                Continue with Google
              </a>
            ) : (
              <div
                title="Додайте GOOGLE_CLIENT_ID і GOOGLE_CLIENT_SECRET у .env координатора"
                className="w-full flex items-center justify-center gap-2.5 py-2.5 border border-[#1F2937] rounded-lg text-sm text-gray-600 cursor-not-allowed select-none"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" opacity="0.4"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
                Google — не налаштовано
              </div>
            )}
            {oauthProviders.github ? (
              <a
                href="/api/v1/auth/oauth/github"
                className="w-full flex items-center justify-center gap-2.5 py-2.5 border border-[#1F2937] hover:border-gray-500 rounded-lg text-sm text-gray-300 hover:text-white transition-colors"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/></svg>
                Continue with GitHub
              </a>
            ) : (
              <div
                title="Додайте GITHUB_CLIENT_ID і GITHUB_CLIENT_SECRET у .env координатора"
                className="w-full flex items-center justify-center gap-2.5 py-2.5 border border-[#1F2937] rounded-lg text-sm text-gray-600 cursor-not-allowed select-none"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" opacity="0.4"><path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/></svg>
                GitHub — не налаштовано
              </div>
            )}
          </div>
          <p className="text-[10px] text-gray-700 text-center mt-2">OAuth2 недоступний для ADMIN. Потребує налаштування env-змінних.</p>

          <div className="mt-5 text-center text-xs text-gray-500">
            Немає акаунту? <Link to="/register" className="text-[#FFB300] hover:underline">Зареєструватись</Link>
          </div>
        </div>

        {/* Col 2: Quick Access */}
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-6">
          <h3 className="text-sm font-semibold text-gray-300 mb-4">Швидкий вхід (демо)</h3>
          <div className="space-y-3">
            {QUICK_USERS.map((u) => (
              <button
                key={u.email}
                onClick={() => handleQuickLogin(u)}
                disabled={loading}
                className={`w-full text-left p-3.5 rounded-lg bg-[#0A0E14] border ${u.color} transition-all disabled:opacity-40`}
              >
                <div className="flex items-center gap-2 mb-1">
                  {u.icon}
                  <span className="font-semibold text-[#FFB300] text-sm">{u.label}</span>
                </div>
                <p className="text-xs text-gray-500 mb-1.5 leading-relaxed">{u.desc}</p>
                <code className="text-[10px] text-gray-600 font-mono">{u.email}</code>
              </button>
            ))}
          </div>
          <p className="mt-4 text-[10px] text-gray-600 leading-relaxed">
            Тестові акаунти з різними рівнями доступу. Пароль: <span className="font-mono">password123</span>
          </p>
        </div>

        {/* Col 3: Permissions matrix */}
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-6">
          <h3 className="text-sm font-semibold text-gray-300 mb-4">Матриця прав доступу</h3>
          <div className="overflow-hidden rounded-lg border border-[#1F2937]">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#1F2937]/60">
                  <th className="px-3 py-2 text-left text-gray-500 font-medium w-1/2">Дія</th>
                  <th className="px-2 py-2 text-center text-red-400 font-medium">ADM</th>
                  <th className="px-2 py-2 text-center text-blue-400 font-medium">EDT</th>
                  <th className="px-2 py-2 text-center text-green-400 font-medium">VWR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {PERMISSIONS.map((p) => (
                  <tr key={p.action} className="hover:bg-[#1F2937]/20">
                    <td className="px-3 py-1.5 text-gray-400">{p.action}</td>
                    <td className="px-2 py-1.5 text-center">
                      {p.admin ? <Check size={12} className="inline text-green-400" /> : <X size={12} className="inline text-gray-700" />}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      {p.editor ? <Check size={12} className="inline text-green-400" /> : <X size={12} className="inline text-gray-700" />}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      {p.viewer ? <Check size={12} className="inline text-green-400" /> : <X size={12} className="inline text-gray-700" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 space-y-1.5 text-xs text-gray-600 leading-relaxed">
            <div><span className="text-gray-500">Zero-knowledge:</span> сервер ніколи не бачить ваш пароль або ключ шифрування.</div>
            <div><span className="text-gray-500">Argon2id KDF:</span> ключ генерується у браузері (~600мс), захист від brute-force.</div>
            <div><span className="text-gray-500">Ed25519:</span> кожен маніфест підписується координатором.</div>
          </div>
        </div>

      </div>
    </div>
  );
}
