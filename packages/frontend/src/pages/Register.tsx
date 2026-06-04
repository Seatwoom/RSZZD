import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, Link } from 'react-router-dom';
import { RegistrationFormSchema } from '../schemas/forms.js';
import { generateMEK, generateAuthProof, generateRandomSalt } from '../crypto/kdf.js';
import {
  Eye, Shield, Edit3, User, ChevronRight, Github, Chrome,
  Smartphone, CheckCircle, AlertTriangle, Lock, Copy,
} from 'lucide-react';
import { useAuth } from '../store/auth.js';

type Role = 'ADMIN' | 'EDITOR' | 'VIEWER';
type Step = 'role' | 'credentials' | 'mfa';

const ROLE_INFO: Record<Role, {
  label: string; desc: string; authMethods: string[];
  mfaRequired: boolean; color: string; icon: React.ReactNode;
}> = {
  ADMIN: {
    label: 'Administrator',
    desc: 'Повний контроль над кластером, користувачами та аудитом',
    authMethods: ['local'],
    mfaRequired: true,
    color: 'border-red-500/40 hover:border-red-500/60 text-red-400',
    icon: <Shield size={20} />,
  },
  EDITOR: {
    label: 'Data Editor',
    desc: 'Завантаження файлів, нотатки, управління власними даними',
    authMethods: ['local', 'github'],
    mfaRequired: false,
    color: 'border-blue-500/40 hover:border-blue-500/60 text-blue-400',
    icon: <Edit3 size={20} />,
  },
  VIEWER: {
    label: 'Viewer',
    desc: 'Перегляд та скачування файлів і нотаток (тільки читання)',
    authMethods: ['local', 'google'],
    mfaRequired: false,
    color: 'border-green-500/40 hover:border-green-500/60 text-green-400',
    icon: <User size={20} />,
  },
};

export default function Register() {
  const navigate = useNavigate();
  const setSession = useAuth(s => s.setSession);

  const [step, setStep]               = useState<Step>('role');
  const [role, setRole]               = useState<Role>('VIEWER');
  const [authMethod, setAuthMethod]   = useState<'local' | 'github' | 'google'>('local');
  const [loading, setLoading]         = useState(false);
  const [progress, setProgress]       = useState(0);
  const [error, setError]             = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [mfa, setMfa]                 = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpInput, setTotpInput]     = useState('');
  const [mfaCopied, setMfaCopied]     = useState(false);
  const [inviteCode, setInviteCode]   = useState('');

  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(RegistrationFormSchema),
  });

  const roleInfo = ROLE_INFO[role];

  // Крок 1: вибір ролі
  const goToCredentials = () => {
    setError(null);
    setAuthMethod('local');
    setStep('credentials');
  };

  // Крок 2: реєстрація (local) або OAuth redirect
  const onSubmit = async (data: any) => {
    if (authMethod !== 'local') {
      window.location.href = `/api/v1/auth/oauth/${authMethod}?role=${role}`;
      return;
    }

    setLoading(true); setError(null); setProgress(10);
    try {
      const salt = generateRandomSalt();
      const argon2Params = { t: 3, m: 65536, p: 4 };

      setProgress(30);
      const mek = await generateMEK(data.password, salt, argon2Params);
      setProgress(60);
      const authProof = await generateAuthProof(mek);

      const keyPair = await window.crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey', 'deriveBits'],
      );
      const exportedPubKey = await window.crypto.subtle.exportKey('spki', keyPair.publicKey);
      const pubKeyBase64 = btoa(String.fromCharCode(...new Uint8Array(exportedPubKey)));

      setProgress(80);
      const regRes = await fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data.email, salt, authProof, argon2Params,
          publicKey: pubKeyBase64, role,
          ...(role === 'ADMIN' ? { inviteCode } : {}),
        }),
      });

      const regData = await regRes.json();
      if (!regRes.ok) throw new Error(regData.error?.message || 'Registration failed');

      setSession(regData.accessToken, mek);
      setAccessToken(regData.accessToken);

      if (regData.requireMfaSetup) {
        // ADMIN — обов'язкове налаштування 2FA
        const mfaRes = await fetch('/api/v1/auth/mfa/setup', {
          method: 'POST',
          headers: { Authorization: `Bearer ${regData.accessToken}` },
        });
        const mfaData = await mfaRes.json();
        setMfa(mfaData);
        setStep('mfa');
      } else {
        navigate('/dashboard');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false); setProgress(0);
    }
  };

  // Крок 3: підтвердження TOTP
  const confirmMfa = async () => {
    if (totpInput.length !== 6 || !accessToken) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/v1/auth/mfa/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ totpCode: totpInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Невірний код');
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const copySecret = () => {
    if (!mfa) return;
    void navigator.clipboard.writeText(mfa.secret);
    setMfaCopied(true);
    setTimeout(() => setMfaCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[#0A0E14] text-[#E5E7EB] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-lg">
        {/* Header */}
        <div className="flex items-center gap-3 justify-center mb-6">
          <div className="w-10 h-10 rounded-full bg-[#FFB300]/10 border border-[#FFB300]/30 flex items-center justify-center">
            <Eye size={20} className="text-[#FFB300]" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#FFB300]">ARGUS</h1>
            <p className="text-xs text-gray-500">Реєстрація нового акаунту</p>
          </div>
        </div>

        {/* Progress steps */}
        <div className="flex items-center justify-center gap-2 mb-6">
          {(['role', 'credentials', 'mfa'] as Step[]).map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
                step === s ? 'bg-[#FFB300] text-black'
                : ['credentials', 'mfa'].indexOf(step) > ['credentials', 'mfa'].indexOf(s as any)
                  ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                  : 'bg-[#1F2937] text-gray-500'
              }`}>{i + 1}</div>
              {i < 2 && <div className={`w-8 h-px ${['credentials', 'mfa'].indexOf(step) > i ? 'bg-green-500/40' : 'bg-[#1F2937]'}`} />}
            </div>
          ))}
        </div>

        <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl p-7">
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg mb-4 text-sm flex items-center gap-2">
              <AlertTriangle size={14} /> {error}
            </div>
          )}

          {/* ── Крок 1: вибір ролі ── */}
          {step === 'role' && (
            <div>
              <h2 className="text-base font-semibold text-white mb-1">Оберіть роль</h2>
              <p className="text-xs text-gray-500 mb-5">
                Роль визначає ваші права доступу та дозволені методи входу
              </p>

              <div className="space-y-3 mb-6">
                {(Object.entries(ROLE_INFO) as [Role, typeof ROLE_INFO['ADMIN']][]).map(([r, info]) => (
                  <button
                    key={r}
                    onClick={() => setRole(r)}
                    className={`w-full text-left p-4 rounded-xl border transition-all ${
                      role === r
                        ? info.color + ' bg-current/5'
                        : 'border-[#1F2937] hover:border-[#1F2937]/80'
                    } bg-[#0A0E14]`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className={info.color}>{info.icon}</span>
                        <div>
                          <div className="font-semibold text-sm text-white">{info.label}</div>
                          <div className="text-xs text-gray-500 mt-0.5">{info.desc}</div>
                        </div>
                      </div>
                      {role === r && <CheckCircle size={16} className="text-[#FFB300] shrink-0" />}
                    </div>
                    <div className="flex items-center gap-2 mt-3">
                      <span className="text-[10px] text-gray-600 uppercase tracking-wider">Вхід:</span>
                      {info.authMethods.map(m => (
                        <span key={m} className="text-[10px] px-1.5 py-0.5 rounded bg-[#1F2937] text-gray-400">
                          {m === 'local' ? 'Email+пароль' : m === 'github' ? 'GitHub' : 'Google'}
                        </span>
                      ))}
                      {info.mfaRequired && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 border border-red-500/20">
                          2FA обов'язково
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>

              {role === 'ADMIN' && (
                <div className="mb-4">
                  <label className="block text-xs font-medium text-gray-400 mb-1.5">
                    Код запрошення ADMIN <span className="text-red-400">*</span>
                  </label>
                  <input
                    value={inviteCode}
                    onChange={e => setInviteCode(e.target.value)}
                    placeholder="Отримайте у системного адміністратора"
                    className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-2.5 text-white text-sm focus:border-[#FFB300] outline-none font-mono"
                  />
                </div>
              )}

              <button
                onClick={goToCredentials}
                disabled={role === 'ADMIN' && !inviteCode.trim()}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#FFB300] hover:bg-yellow-500 text-black font-bold rounded-lg transition-colors disabled:opacity-40"
              >
                Далі <ChevronRight size={16} />
              </button>
            </div>
          )}

          {/* ── Крок 2: спосіб входу + дані ── */}
          {step === 'credentials' && (
            <div>
              <div className="flex items-center gap-2 mb-5">
                <button onClick={() => setStep('role')} className="text-gray-500 hover:text-white text-xs">
                  ← Назад
                </button>
                <span className={`flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium border ${roleInfo.color} bg-current/5`}>
                  {roleInfo.icon} {roleInfo.label}
                </span>
              </div>

              <h2 className="text-base font-semibold text-white mb-4">Спосіб входу</h2>

              {/* Метод аутентифікації */}
              {roleInfo.authMethods.length > 1 && (
                <div className="flex gap-2 mb-5">
                  {roleInfo.authMethods.map(m => (
                    <button
                      key={m}
                      onClick={() => setAuthMethod(m as any)}
                      className={`flex-1 flex items-center justify-center gap-2 py-2 text-sm rounded-lg border transition-colors ${
                        authMethod === m
                          ? 'border-[#FFB300]/40 bg-[#FFB300]/5 text-[#FFB300]'
                          : 'border-[#1F2937] text-gray-400 hover:border-[#1F2937]/60'
                      }`}
                    >
                      {m === 'local' && <Lock size={14} />}
                      {m === 'github' && <Github size={14} />}
                      {m === 'google' && <Chrome size={14} />}
                      {m === 'local' ? 'Email+пароль' : m === 'github' ? 'GitHub' : 'Google'}
                    </button>
                  ))}
                </div>
              )}

              {authMethod === 'local' ? (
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
                    <label className="block text-xs font-medium text-gray-400 mb-1.5">Пароль</label>
                    <input
                      type="password"
                      {...register('password')}
                      className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg p-2.5 focus:border-[#FFB300] outline-none text-white text-sm transition-colors"
                      placeholder="••••••••"
                    />
                    {errors.password && <p className="text-red-400 text-xs mt-1">{errors.password.message as string}</p>}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1.5">Підтвердження пароля</label>
                    <input
                      type="password"
                      {...register('confirmPassword')}
                      className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg p-2.5 focus:border-[#FFB300] outline-none text-white text-sm transition-colors"
                      placeholder="••••••••"
                    />
                    {errors.confirmPassword && <p className="text-red-400 text-xs mt-1">{errors.confirmPassword.message as string}</p>}
                  </div>

                  {roleInfo.mfaRequired && (
                    <div className="flex items-start gap-2 p-3 bg-red-500/5 border border-red-500/15 rounded-lg text-xs text-red-400">
                      <Smartphone size={14} className="shrink-0 mt-0.5" />
                      Після реєстрації потрібно підключити Google Authenticator (обов'язково для ADMIN)
                    </div>
                  )}

                  <div className="flex items-start gap-2 p-3 bg-[#1F2937]/40 rounded-lg text-xs text-gray-500">
                    <AlertTriangle size={12} className="shrink-0 mt-0.5 text-[#FFB300]" />
                    Zero-Knowledge: пароль ніколи не передається на сервер. Якщо втратите — дані незворотньо недоступні.
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#FFB300] hover:bg-yellow-500 text-black font-bold py-2.5 rounded-lg transition-colors disabled:opacity-50 text-sm"
                  >
                    {loading ? `Генерація ключів… ${progress}%` : 'Зареєструватись'}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 bg-[#0A0E14] border border-[#1F2937] rounded-lg text-sm text-gray-400">
                    <p className="mb-2">Вас буде перенаправлено на {authMethod === 'github' ? 'GitHub' : 'Google'} для авторизації.</p>
                    <p className="text-xs text-gray-600">Після підтвердження — автоматична реєстрація з роллю <span className="text-[#FFB300]">{roleInfo.label}</span>.</p>
                  </div>
                  <button
                    onClick={() => void onSubmit({})}
                    className="w-full flex items-center justify-center gap-2 py-2.5 border border-[#1F2937] hover:border-gray-500 text-gray-300 hover:text-white rounded-lg transition-colors text-sm"
                  >
                    {authMethod === 'github' ? <Github size={16} /> : <Chrome size={16} />}
                    Продовжити з {authMethod === 'github' ? 'GitHub' : 'Google'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── Крок 3: TOTP налаштування ── */}
          {step === 'mfa' && mfa && (
            <div>
              <div className="flex items-center gap-2 mb-5">
                <Smartphone size={18} className="text-[#FFB300]" />
                <h2 className="text-base font-semibold text-white">Підключення Google Authenticator</h2>
              </div>

              <div className="space-y-5">
                <div className="p-3 bg-red-500/5 border border-red-500/15 rounded-lg text-xs text-red-400 flex items-start gap-2">
                  <Shield size={13} className="shrink-0 mt-0.5" />
                  2FA обов'язкова для ADMIN. Без неї вхід буде заблокований.
                </div>

                <div>
                  <p className="text-sm text-gray-300 mb-3">
                    1. Відкрийте Google Authenticator на телефоні<br />
                    2. Натисніть "+" → "Сканувати QR-код"<br />
                    3. Відскануйте код нижче
                  </p>
                  <div className="flex justify-center mb-4">
                    <img src={mfa.qrDataUrl} alt="TOTP QR Code" className="w-44 h-44 rounded-lg border border-[#1F2937]" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs text-gray-500">Або введіть секрет вручну:</span>
                    <button onClick={copySecret} className="flex items-center gap-1 text-xs text-[#FFB300] hover:underline">
                      <Copy size={11} /> {mfaCopied ? 'Скопійовано!' : 'Копіювати'}
                    </button>
                  </div>
                  <div className="bg-[#0A0E14] border border-[#1F2937] rounded px-3 py-2 font-mono text-xs text-gray-300 break-all select-all">
                    {mfa.secret}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1.5">
                    Введіть 6-значний код для підтвердження
                  </label>
                  <input
                    value={totpInput}
                    onChange={e => setTotpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-2.5 text-white text-center text-2xl font-mono tracking-widest focus:border-[#FFB300] outline-none"
                  />
                </div>

                <button
                  onClick={() => void confirmMfa()}
                  disabled={totpInput.length !== 6 || loading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#FFB300] hover:bg-yellow-500 text-black font-bold rounded-lg transition-colors disabled:opacity-40"
                >
                  <CheckCircle size={16} /> Підтвердити та увійти
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="text-center text-xs text-gray-600 mt-4">
          Вже є акаунт? <Link to="/login" className="text-[#FFB300] hover:underline">Увійти</Link>
        </div>
      </div>
    </div>
  );
}
