import { useAuth, ROLE_LABEL, ROLE_COLOR, type Role } from '../store/auth.js';
import { useNavigate } from 'react-router-dom';
import { Settings as SettingsIcon, Lock, Shield, Database, Key } from 'lucide-react';

export default function Settings() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;
  const role = user.role as Role;

  return (
    <div className="max-w-2xl">
      <div className="flex items-center gap-3 mb-6">
        <SettingsIcon size={20} className="text-[#FFB300]" />
        <h2 className="text-xl font-bold text-white">Налаштування</h2>
      </div>

      {/* Account */}
      <section className="bg-[#0F1419] border border-[#1F2937] rounded-lg mb-4">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
          <Shield size={15} className="text-[#FFB300]" />
          <span className="text-sm font-medium text-white">Акаунт</span>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <div className="text-sm text-white">{user.email}</div>
              <div className="text-xs text-gray-500 mt-0.5">Email акаунту</div>
            </div>
            <span className={`px-2 py-1 text-xs rounded font-medium ${ROLE_COLOR[role]}`}>
              {ROLE_LABEL[role]}
            </span>
          </div>
          <hr className="border-[#1F2937]" />
          <div>
            <div className="text-sm text-white mb-1">Метод входу</div>
            <div className="text-xs text-gray-400">local (Argon2id + HKDF)</div>
          </div>
        </div>
      </section>

      {/* Cryptography */}
      <section className="bg-[#0F1419] border border-[#1F2937] rounded-lg mb-4">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
          <Key size={15} className="text-[#FFB300]" />
          <span className="text-sm font-medium text-white">Криптографія</span>
        </div>
        <div className="p-5 space-y-3 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-400">Алгоритм шифрування</span>
            <span className="text-[#FFB300] font-mono text-xs">AES-256-GCM</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">KDF</span>
            <span className="text-[#FFB300] font-mono text-xs">Argon2id (t=3, m=64MiB, p=4)</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">Підпис маніфестів</span>
            <span className="text-[#FFB300] font-mono text-xs">Ed25519</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">Wrapping DEK</span>
            <span className="text-[#FFB300] font-mono text-xs">AES-Key-Wrap-256</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">IV derivation</span>
            <span className="text-[#FFB300] font-mono text-xs">HKDF-SHA256 per chunk</span>
          </div>
          <hr className="border-[#1F2937]" />
          <div className="text-xs text-gray-600 leading-relaxed">
            Всі ключі генеруються і зберігаються виключно у вашому браузері.
            Сервер бачить лише зашифровані дані — це принцип zero-knowledge.
          </div>
        </div>
      </section>

      {/* Security */}
      <section className="bg-[#0F1419] border border-[#1F2937] rounded-lg mb-4">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
          <Lock size={15} className="text-[#FFB300]" />
          <span className="text-sm font-medium text-white">Безпека</span>
        </div>
        <div className="p-5 space-y-3 text-sm">
          <div className="flex justify-between items-center">
            <div>
              <div className="text-white">MFA (TOTP)</div>
              <div className="text-xs text-gray-500">Двофакторна автентифікація</div>
            </div>
            <span className="text-xs text-gray-600 border border-[#1F2937] rounded px-2 py-1">V2</span>
          </div>
          <hr className="border-[#1F2937]" />
          <div className="flex justify-between items-center">
            <div>
              <div className="text-white">Password Recovery</div>
              <div className="text-xs text-gray-500">Shamir Secret Sharing (SSS k=3/n=5)</div>
            </div>
            <span className="text-xs text-gray-600 border border-[#1F2937] rounded px-2 py-1">V2</span>
          </div>
        </div>
      </section>

      {role === 'ADMIN' && (
        <section className="bg-[#0F1419] border border-[#1F2937] rounded-lg mb-4">
          <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
            <Database size={15} className="text-[#FFB300]" />
            <span className="text-sm font-medium text-white">Кластер (admin)</span>
          </div>
          <div className="p-5 text-sm space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-gray-400">Replication factor</span>
              <span className="text-white font-mono">3</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-gray-400">Chunk size</span>
              <span className="text-white font-mono">4 MiB</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-gray-400">GC delay</span>
              <span className="text-white font-mono">7 днів</span>
            </div>
            <div className="text-xs text-gray-600">Налаштування кластера доступні у V2.</div>
          </div>
        </section>
      )}

      <div className="flex gap-3">
        <button
          onClick={() => { logout(); navigate('/login'); }}
          className="px-4 py-2 text-sm text-red-400 hover:text-red-300 border border-red-500/20 hover:border-red-500/40 rounded-lg transition-colors"
        >
          Вийти з акаунту
        </button>
      </div>
    </div>
  );
}
