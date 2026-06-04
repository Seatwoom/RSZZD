import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, HardDrive, FileText, Activity, ShieldCheck, Server,
  TrendingUp, Clock, Upload, Eye, BookOpen, AlertTriangle,
  CheckCircle, XCircle, Layers,
} from 'lucide-react';
import { api } from '../api/client.js';
import { useAuth } from '../store/auth.js';

function fmt(bytes: number): string {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let v = bytes;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${u[i]}`;
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'щойно';
  if (m < 60) return `${m} хв тому`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} год тому`;
  return `${Math.floor(h / 24)} дн тому`;
}

function StatCard({ icon, label, value, sub, color = 'yellow' }: {
  icon: React.ReactNode; label: string; value: string | number; sub?: string; color?: string;
}) {
  const colors: Record<string, string> = {
    yellow: 'text-[#FFB300] bg-[#FFB300]/10 border-[#FFB300]/20',
    green:  'text-green-400 bg-green-500/10 border-green-500/20',
    blue:   'text-blue-400 bg-blue-500/10 border-blue-500/20',
    red:    'text-red-400 bg-red-500/10 border-red-500/20',
    purple: 'text-purple-400 bg-purple-500/10 border-purple-500/20',
  };
  return (
    <div className={`rounded-xl border p-5 flex items-start gap-4 ${colors[color]}`}>
      <div className={`p-2.5 rounded-lg bg-current/10`}>{icon}</div>
      <div>
        <div className="text-2xl font-bold text-white">{value}</div>
        <div className="text-sm text-gray-400 mt-0.5">{label}</div>
        {sub && <div className="text-xs text-gray-600 mt-1">{sub}</div>}
      </div>
    </div>
  );
}

function MiniBar({ pct, color = '#FFB300' }: { pct: number; color?: string }) {
  return (
    <div className="w-full bg-[#1F2937] h-1.5 rounded-full overflow-hidden">
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
    </div>
  );
}

// ── ADMIN ─────────────────────────────────────────────────────────────────────

type AdminStats = {
  role: 'ADMIN';
  totalUsers: number; activeToday: number;
  totalFiles: number; totalStorage: number;
  notesCount: number; healthyNodes: number; totalNodes: number;
  roleDistribution: Record<string, number>;
  activityChart: { date: string; count: number }[];
  recentAudit: { id: number; action: string; userEmail: string; success: boolean; timestamp: string; resource: string | null }[];
};

function AdminDashboard({ s }: { s: AdminStats }) {
  const maxActivity = Math.max(...s.activityChart.map(d => d.count), 1);
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Огляд системи</h2>
        <p className="text-xs text-gray-500">Повна статистика кластера ARGUS в реальному часі</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={<Users size={18} />} label="Всього користувачів" value={s.totalUsers}
          sub={`${s.activeToday} активних сьогодні`} color="yellow" />
        <StatCard icon={<FileText size={18} />} label="Файлів у кластері" value={s.totalFiles}
          sub={fmt(s.totalStorage)} color="blue" />
        <StatCard icon={<BookOpen size={18} />} label="Нотаток" value={s.notesCount} color="purple" />
        <StatCard icon={<Server size={18} />} label="Вузлів" value={`${s.healthyNodes}/${s.totalNodes}`}
          sub={s.healthyNodes === s.totalNodes ? 'Всі здорові' : `${s.totalNodes - s.healthyNodes} недоступних`}
          color={s.healthyNodes === s.totalNodes ? 'green' : 'red'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Активність за 7 днів */}
        <div className="lg:col-span-2 bg-[#0F1419] border border-[#1F2937] rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp size={15} className="text-[#FFB300]" />
            <h3 className="text-sm font-semibold text-gray-300">Активність (7 днів)</h3>
          </div>
          <div className="flex items-end gap-1.5 h-24">
            {s.activityChart.map(d => (
              <div key={d.date} className="flex-1 flex flex-col items-center gap-1">
                <div
                  className="w-full bg-[#FFB300]/70 rounded-t"
                  style={{ height: `${(d.count / maxActivity) * 80}px`, minHeight: d.count > 0 ? '4px' : '0' }}
                />
                <span className="text-[9px] text-gray-600">{d.date.slice(5)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Розподіл ролей */}
        <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Layers size={15} className="text-[#FFB300]" />
            <h3 className="text-sm font-semibold text-gray-300">Розподіл ролей</h3>
          </div>
          <div className="space-y-3">
            {[
              { role: 'ADMIN',  color: '#ef4444', label: 'Administrator' },
              { role: 'EDITOR', color: '#3b82f6', label: 'Editor' },
              { role: 'VIEWER', color: '#22c55e', label: 'Viewer' },
            ].map(({ role, color, label }) => {
              const count = s.roleDistribution[role] ?? 0;
              const pct = s.totalUsers > 0 ? (count / s.totalUsers) * 100 : 0;
              return (
                <div key={role}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">{label}</span>
                    <span className="text-white font-mono">{count}</span>
                  </div>
                  <MiniBar pct={pct} color={color} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Останні події аудиту */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#1F2937]">
          <div className="flex items-center gap-2">
            <Activity size={15} className="text-[#FFB300]" />
            <span className="text-sm font-semibold text-gray-300">Останні події журналу</span>
          </div>
          <Link to="/audit" className="text-xs text-[#FFB300] hover:underline">Весь журнал</Link>
        </div>
        <div className="divide-y divide-[#1F2937]">
          {s.recentAudit.map(e => (
            <div key={e.id} className="flex items-center gap-3 px-5 py-2.5">
              {e.success
                ? <CheckCircle size={13} className="text-green-400 shrink-0" />
                : <XCircle size={13} className="text-red-400 shrink-0" />}
              <span className="font-mono text-xs text-[#FFB300] w-40 shrink-0">{e.action}</span>
              <span className="text-xs text-gray-400 truncate flex-1">{e.userEmail}</span>
              {e.resource && <span className="text-xs text-gray-600 font-mono truncate max-w-[120px]">{e.resource.slice(0, 12)}…</span>}
              <span className="text-xs text-gray-600 shrink-0">{timeAgo(e.timestamp)}</span>
            </div>
          ))}
          {s.recentAudit.length === 0 && (
            <div className="px-5 py-6 text-center text-gray-600 text-sm">Подій ще немає</div>
          )}
        </div>
      </div>

      {/* Швидкі дії */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { to: '/admin/users', icon: <Users size={16} />, label: 'Управління юзерами', color: 'border-red-500/20 hover:border-red-500/40 text-red-400' },
          { to: '/audit',       icon: <Activity size={16} />, label: 'Журнал аудиту', color: 'border-[#FFB300]/20 hover:border-[#FFB300]/40 text-[#FFB300]' },
          { to: '/cluster',     icon: <Server size={16} />, label: 'Кластер', color: 'border-blue-500/20 hover:border-blue-500/40 text-blue-400' },
          { to: '/files',       icon: <FileText size={16} />, label: 'Всі файли', color: 'border-green-500/20 hover:border-green-500/40 text-green-400' },
        ].map(({ to, icon, label, color }) => (
          <Link key={to} to={to}
            className={`flex items-center gap-2.5 p-4 rounded-xl bg-[#0F1419] border transition-colors ${color}`}>
            {icon}
            <span className="text-sm font-medium">{label}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

// ── EDITOR ────────────────────────────────────────────────────────────────────

type EditorStats = {
  role: 'EDITOR';
  ownFiles: number; ownStorage: number; quota: number; quotaPct: number;
  ownNotes: number; sharedFiles: number; sharedNotes: number;
  recentUploads: { id: string; filename: string; totalSize: number; status: string; createdAt: string }[];
};

function EditorDashboard({ s }: { s: EditorStats }) {
  const quotaColor = s.quotaPct > 85 ? '#ef4444' : s.quotaPct > 60 ? '#f59e0b' : '#FFB300';
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Мій простір</h2>
        <p className="text-xs text-gray-500">Ваші файли, нотатки та спільний доступ</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={<FileText size={18} />} label="Моїх файлів" value={s.ownFiles}
          sub={fmt(s.ownStorage)} color="yellow" />
        <StatCard icon={<BookOpen size={18} />} label="Моїх нотаток" value={s.ownNotes} color="blue" />
        <StatCard icon={<Eye size={18} />} label="Доступних файлів" value={s.sharedFiles}
          sub="надано іншими" color="green" />
        <StatCard icon={<ShieldCheck size={18} />} label="Доступних нотаток" value={s.sharedNotes}
          sub="надано іншими" color="purple" />
      </div>

      {/* Квота */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <HardDrive size={15} className="text-[#FFB300]" />
            <span className="text-sm font-semibold text-gray-300">Використано сховище</span>
          </div>
          <span className="text-sm font-mono text-white">{fmt(s.ownStorage)} / {fmt(s.quota)}</span>
        </div>
        <MiniBar pct={s.quotaPct} color={quotaColor} />
        <div className="flex justify-between text-xs text-gray-600 mt-1.5">
          <span>{s.quotaPct}% використано</span>
          <span>{fmt(s.quota - s.ownStorage)} вільно</span>
        </div>
        {s.quotaPct > 85 && (
          <div className="flex items-center gap-2 mt-3 text-xs text-red-400">
            <AlertTriangle size={12} />
            Сховище майже повне. Видаліть непотрібні файли.
          </div>
        )}
      </div>

      {/* Останні завантаження */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#1F2937]">
          <div className="flex items-center gap-2">
            <Clock size={15} className="text-[#FFB300]" />
            <span className="text-sm font-semibold text-gray-300">Останні завантаження</span>
          </div>
          <Link to="/files" className="text-xs text-[#FFB300] hover:underline">Всі файли</Link>
        </div>
        {s.recentUploads.length === 0 ? (
          <div className="px-5 py-8 text-center text-gray-600 text-sm">Файлів ще немає. Завантажте перший!</div>
        ) : (
          <div className="divide-y divide-[#1F2937]">
            {s.recentUploads.map(f => (
              <Link key={f.id} to={`/files/${f.id}`}
                className="flex items-center gap-3 px-5 py-3 hover:bg-[#1F2937]/30 transition-colors">
                <FileText size={14} className="text-[#FFB300] shrink-0" />
                <span className="text-sm text-white truncate flex-1">{f.filename}</span>
                <span className="text-xs text-gray-500 shrink-0">{fmt(f.totalSize)}</span>
                <span className={`text-xs px-1.5 py-0.5 rounded shrink-0 ${
                  f.status === 'READY' ? 'bg-green-500/10 text-green-400' : 'bg-yellow-500/10 text-yellow-400'}`}>
                  {f.status}
                </span>
                <span className="text-xs text-gray-600 shrink-0">{timeAgo(f.createdAt)}</span>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Швидкі дії */}
      <div className="grid grid-cols-2 gap-3">
        <Link to="/files"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#0F1419] border border-[#FFB300]/20 hover:border-[#FFB300]/40 text-[#FFB300] transition-colors">
          <Upload size={16} /><span className="text-sm font-medium">Завантажити файл</span>
        </Link>
        <Link to="/notes"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#0F1419] border border-blue-500/20 hover:border-blue-500/40 text-blue-400 transition-colors">
          <BookOpen size={16} /><span className="text-sm font-medium">Нові нотатки</span>
        </Link>
      </div>
    </div>
  );
}

// ── VIEWER ────────────────────────────────────────────────────────────────────

type ViewerStats = {
  role: 'VIEWER';
  accessibleFiles: number; accessibleNotes: number;
  recentActivity: { id: number; action: string; success: boolean; timestamp: string; resource: string | null }[];
};

function ViewerDashboard({ s }: { s: ViewerStats }) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Мій доступ</h2>
        <p className="text-xs text-gray-500">Файли та нотатки, до яких вам надано доступ</p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <StatCard icon={<FileText size={18} />} label="Доступних файлів" value={s.accessibleFiles}
          sub="надано власниками" color="yellow" />
        <StatCard icon={<BookOpen size={18} />} label="Доступних нотаток" value={s.accessibleNotes}
          sub="надано власниками" color="blue" />
      </div>

      {/* Інфо про роль */}
      <div className="bg-green-500/5 border border-green-500/15 rounded-xl p-5">
        <div className="flex items-start gap-3">
          <Eye size={18} className="text-green-400 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-green-400 mb-2">Роль VIEWER — тільки читання</h3>
            <ul className="space-y-1.5 text-xs text-gray-400">
              <li className="flex items-center gap-2"><CheckCircle size={11} className="text-green-400" /> Перегляд файлів та нотаток (якщо надано доступ)</li>
              <li className="flex items-center gap-2"><CheckCircle size={11} className="text-green-400" /> Завантаження файлів (тільки власних)</li>
              <li className="flex items-center gap-2"><XCircle size={11} className="text-red-400/60" /> Завантаження нових файлів — недоступно</li>
              <li className="flex items-center gap-2"><XCircle size={11} className="text-red-400/60" /> Видалення — недоступно</li>
              <li className="flex items-center gap-2"><XCircle size={11} className="text-red-400/60" /> Зміна прав доступу — недоступно</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Остання активність */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
          <Clock size={15} className="text-[#FFB300]" />
          <span className="text-sm font-semibold text-gray-300">Моя активність</span>
        </div>
        {s.recentActivity.length === 0 ? (
          <div className="px-5 py-8 text-center text-gray-600 text-sm">Активності ще немає</div>
        ) : (
          <div className="divide-y divide-[#1F2937]">
            {s.recentActivity.map(e => (
              <div key={e.id} className="flex items-center gap-3 px-5 py-2.5">
                {e.success
                  ? <CheckCircle size={13} className="text-green-400 shrink-0" />
                  : <XCircle size={13} className="text-red-400 shrink-0" />}
                <span className="font-mono text-xs text-[#FFB300]">{e.action}</span>
                {e.resource && <span className="text-xs text-gray-600 font-mono truncate">{e.resource.slice(0, 16)}…</span>}
                <span className="text-xs text-gray-600 ml-auto shrink-0">{timeAgo(e.timestamp)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Link to="/files"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#0F1419] border border-[#FFB300]/20 hover:border-[#FFB300]/40 text-[#FFB300] transition-colors">
          <FileText size={16} /><span className="text-sm font-medium">Переглянути файли</span>
        </Link>
        <Link to="/notes"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#0F1419] border border-blue-500/20 hover:border-blue-500/40 text-blue-400 transition-colors">
          <BookOpen size={16} /><span className="text-sm font-medium">Переглянути нотатки</span>
        </Link>
      </div>
    </div>
  );
}

// ── ROOT ──────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState<AdminStats | EditorStats | ViewerStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<AdminStats | EditorStats | ViewerStats>('/api/v1/stats')
      .then(setStats)
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (!user) return null;
  if (error) return <div className="p-6 text-red-400 text-sm">{error}</div>;
  if (!stats) return (
    <div className="flex items-center gap-3 p-6 text-gray-500 text-sm">
      <div className="w-4 h-4 border-2 border-gray-600 border-t-[#FFB300] rounded-full animate-spin" />
      Завантаження...
    </div>
  );

  if (stats.role === 'ADMIN')  return <AdminDashboard s={stats} />;
  if (stats.role === 'EDITOR') return <EditorDashboard s={stats} />;
  return <ViewerDashboard s={stats as ViewerStats} />;
}
