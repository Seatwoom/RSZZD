import { useEffect, useState } from 'react';
import { X, Plus, Trash2, Eye, Edit3, EyeOff, Users } from 'lucide-react';
import { api } from '../api/client.js';

type Permission = {
  id: string;
  userId: string;
  email: string;
  userRole: string;
  level: 'READ_WRITE' | 'READ_ONLY' | 'HIDDEN';
  grantedBy: string;
  createdAt: string;
};

type UserOption = { id: string; email: string; role: string };

const LEVEL_META = {
  READ_WRITE: { label: 'Читання + запис', icon: <Edit3 size={13} />, color: 'text-[#FFB300] bg-[#FFB300]/10 border-[#FFB300]/30' },
  READ_ONLY:  { label: 'Тільки читання',  icon: <Eye size={13} />,   color: 'text-blue-400 bg-blue-500/10 border-blue-500/30' },
  HIDDEN:     { label: 'Прихований',      icon: <EyeOff size={13} />,color: 'text-gray-500 bg-gray-700/30 border-gray-600/30' },
};

export default function FilePermissionsModal({
  manifestId, filename, onClose,
}: {
  manifestId: string; filename: string; onClose: () => void;
}) {
  const [perms, setPerms]     = useState<Permission[]>([]);
  const [users, setUsers]     = useState<UserOption[]>([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [selectedLevel, setSelectedLevel] = useState<'READ_WRITE' | 'READ_ONLY' | 'HIDDEN'>('READ_ONLY');
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState<string | null>(null);

  const load = async () => {
    const [p, u] = await Promise.all([
      api.get<Permission[]>(`/api/v1/permissions/files/${manifestId}`),
      api.get<UserOption[]>('/api/v1/users'),
    ]);
    setPerms(p);
    setUsers(u.filter(u => !p.find(p => p.userId === u.id)));
  };

  useEffect(() => { void load(); }, [manifestId]);

  const grantPermission = async () => {
    if (!selectedUser) return;
    setSaving(true); setError(null);
    try {
      await api.put(`/api/v1/permissions/files/${manifestId}`, { userId: selectedUser, level: selectedLevel });
      setSelectedUser('');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const updateLevel = async (userId: string, level: 'READ_WRITE' | 'READ_ONLY' | 'HIDDEN') => {
    setSaving(true);
    try {
      await api.put(`/api/v1/permissions/files/${manifestId}`, { userId, level });
      await load();
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (userId: string) => {
    setSaving(true);
    try {
      await api.del(`/api/v1/permissions/files/${manifestId}/${userId}`);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const availableUsers = users.filter(u => !perms.find(p => p.userId === u.id));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="w-full max-w-lg bg-[#0F1419] border border-[#1F2937] rounded-xl shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1F2937]">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-[#FFB300]" />
            <div>
              <h3 className="text-sm font-semibold text-white">Управління доступом</h3>
              <p className="text-xs text-gray-500 font-mono truncate max-w-[300px]">{filename}</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-white transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Легенда */}
          <div className="grid grid-cols-3 gap-2">
            {(Object.entries(LEVEL_META) as [string, typeof LEVEL_META['READ_WRITE']][]).map(([k, v]) => (
              <div key={k} className={`flex items-center gap-1.5 text-xs px-2 py-1.5 rounded border ${v.color}`}>
                {v.icon} {v.label}
              </div>
            ))}
          </div>

          {/* Поточні права */}
          <div>
            <h4 className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-2">Поточний доступ</h4>
            {perms.length === 0 ? (
              <div className="text-xs text-gray-600 py-2">Ніхто ще не має доступу (окрім власника)</div>
            ) : (
              <div className="space-y-2">
                {perms.map(p => {
                  const meta = LEVEL_META[p.level];
                  return (
                    <div key={p.id} className="flex items-center gap-2 p-2.5 bg-[#0A0E14] border border-[#1F2937] rounded-lg">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-white truncate">{p.email}</div>
                        <div className="text-xs text-gray-600">{p.userRole}</div>
                      </div>
                      <select
                        value={p.level}
                        disabled={saving}
                        onChange={e => void updateLevel(p.userId, e.target.value as any)}
                        className={`text-xs px-2 py-1 rounded border bg-transparent cursor-pointer ${meta.color}`}
                      >
                        <option value="READ_WRITE">Читання + запис</option>
                        <option value="READ_ONLY">Тільки читання</option>
                        <option value="HIDDEN">Прихований</option>
                      </select>
                      <button onClick={() => void revoke(p.userId)} disabled={saving}
                        className="text-gray-600 hover:text-red-400 transition-colors disabled:opacity-40">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Надати доступ */}
          <div>
            <h4 className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-2">Надати доступ</h4>
            {availableUsers.length === 0 ? (
              <div className="text-xs text-gray-600 py-2">Всі користувачі вже мають налаштований доступ</div>
            ) : (
              <div className="flex gap-2">
                <select
                  value={selectedUser}
                  onChange={e => setSelectedUser(e.target.value)}
                  className="flex-1 bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FFB300] outline-none"
                >
                  <option value="">Оберіть користувача...</option>
                  {availableUsers.map(u => (
                    <option key={u.id} value={u.id}>{u.email} ({u.role})</option>
                  ))}
                </select>
                <select
                  value={selectedLevel}
                  onChange={e => setSelectedLevel(e.target.value as any)}
                  className="bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-2 text-sm text-white focus:border-[#FFB300] outline-none"
                >
                  <option value="READ_WRITE">READ_WRITE</option>
                  <option value="READ_ONLY">READ_ONLY</option>
                  <option value="HIDDEN">HIDDEN</option>
                </select>
                <button
                  onClick={() => void grantPermission()}
                  disabled={!selectedUser || saving}
                  className="flex items-center gap-1.5 px-3 py-2 bg-[#FFB300] hover:bg-yellow-500 text-black text-sm font-bold rounded-lg disabled:opacity-40 transition-colors"
                >
                  <Plus size={15} /> Надати
                </button>
              </div>
            )}
            {error && <div className="text-xs text-red-400 mt-2">{error}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
