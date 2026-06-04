import { useCallback, useEffect, useState } from 'react';
import { Users, RefreshCw } from 'lucide-react';
import { api } from '../api/client.js';
import { useAuth, ROLE_COLOR, type Role } from '../store/auth.js';

type UserRow = {
  id: string;
  email: string;
  role: string;
  authMethod: string;
  createdAt: string;
  lastLoginAt: string | null;
  mfaEnabled: boolean;
  fileCount: number;
  storageUsed: number;
};

const ROLES: Role[] = ['ADMIN', 'EDITOR', 'VIEWER'];
const ROLE_LABELS: Record<string, string> = { ADMIN: 'Admin', EDITOR: 'Editor', VIEWER: 'Viewer' };

function fmtStorage(bytes: number): string {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let v = bytes;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${u[i]}`;
}

function fmtDate(d: string | null): string {
  if (!d) return '—';
  return new Date(d).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function AdminUsers() {
  const currentUser = useAuth(s => s.user);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await api.get<UserRow[]>('/api/v1/users'));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const changeRole = async (userId: string, role: Role) => {
    setChanging(userId);
    try {
      await api.patch('/api/v1/users/' + userId, { role });
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, role } : u));
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setChanging(null);
    }
  };

  const totalStorage = users.reduce((s, u) => s + u.storageUsed, 0);
  const totalFiles = users.reduce((s, u) => s + u.fileCount, 0);
  const activeToday = users.filter(u =>
    u.lastLoginAt && Date.now() - new Date(u.lastLoginAt).getTime() < 86400000
  ).length;
  const roleCounts = ROLES.reduce((acc, r) => ({ ...acc, [r]: users.filter(u => u.role === r).length }), {} as Record<Role, number>);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Users size={20} className="text-[#FFB300]" />
          <h2 className="text-xl font-bold text-white">Управління користувачами</h2>
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-gray-400 hover:text-white border border-[#1F2937] rounded-lg hover:border-[#FFB300]/40 transition-colors disabled:opacity-40"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Оновити
        </button>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-4">
          <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Всього юзерів</div>
          <div className="text-2xl font-bold text-white">{users.length}</div>
        </div>
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-4">
          <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Активні (24г)</div>
          <div className="text-2xl font-bold text-[#FFB300]">{activeToday}</div>
        </div>
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-4">
          <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Файлів всього</div>
          <div className="text-2xl font-bold text-blue-400">{totalFiles}</div>
        </div>
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-4">
          <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Сховище</div>
          <div className="text-2xl font-bold text-purple-400">{fmtStorage(totalStorage)}</div>
        </div>
      </div>

      {/* Role distribution */}
      <div className="flex gap-3 mb-5">
        {ROLES.map(r => (
          <div key={r} className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${ROLE_COLOR[r]}`}>
            {ROLE_LABELS[r]}: {roleCounts[r] ?? 0}
          </div>
        ))}
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg mb-4 text-sm">{error}</div>
      )}

      <div className="bg-[#0F1419] rounded-lg border border-[#1F2937] overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#1F2937]/50 text-xs uppercase text-gray-500 tracking-wider">
              <th className="px-5 py-3 font-medium">Email</th>
              <th className="px-5 py-3 font-medium">Метод входу</th>
              <th className="px-5 py-3 font-medium">Роль</th>
              <th className="px-5 py-3 font-medium text-right">Файлів</th>
              <th className="px-5 py-3 font-medium text-right">Сховище</th>
              <th className="px-5 py-3 font-medium">Останній вхід</th>
              <th className="px-5 py-3 font-medium">З</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]">
            {loading && (
              <tr><td colSpan={7} className="px-5 py-8 text-center text-gray-500">Завантаження…</td></tr>
            )}
            {!loading && users.map(u => {
              const isSelf = u.id === currentUser?.id;
              const badgeCls = ROLE_COLOR[u.role as Role] ?? 'bg-gray-500/10 text-gray-400';
              return (
                <tr key={u.id} className="hover:bg-[#1F2937]/30 transition-colors">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-white text-sm">{u.email}</span>
                      {isSelf && <span className="text-[10px] text-gray-500 border border-[#1F2937] rounded px-1">ви</span>}
                      {u.mfaEnabled && <span className="text-[10px] text-[#FFB300] border border-[#FFB300]/20 rounded px-1">MFA</span>}
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <span className="text-xs text-gray-500 uppercase tracking-wide">{u.authMethod}</span>
                  </td>
                  <td className="px-5 py-3">
                    {isSelf ? (
                      <span className={`px-2 py-1 rounded text-xs font-medium ${badgeCls}`}>
                        {ROLE_LABELS[u.role] ?? u.role}
                      </span>
                    ) : (
                      <select
                        value={u.role}
                        disabled={changing === u.id}
                        onChange={e => void changeRole(u.id, e.target.value as Role)}
                        className="bg-[#0A0E14] border border-[#1F2937] rounded px-2 py-1 text-xs text-white focus:border-[#FFB300] outline-none disabled:opacity-40 cursor-pointer"
                      >
                        {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right text-gray-400 text-sm">{u.fileCount}</td>
                  <td className="px-5 py-3 text-right text-gray-400 text-sm">{fmtStorage(u.storageUsed)}</td>
                  <td className="px-5 py-3 text-gray-400 text-sm">{fmtDate(u.lastLoginAt)}</td>
                  <td className="px-5 py-3 text-gray-500 text-xs">{new Date(u.createdAt).toLocaleDateString('uk-UA')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
