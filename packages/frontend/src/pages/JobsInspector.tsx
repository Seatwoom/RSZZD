import { useCallback, useEffect, useState } from 'react';
import { Briefcase, RefreshCw, CheckCircle, XCircle, Clock, AlertCircle } from 'lucide-react';
import { api } from '../api/client.js';

type Job = {
  id: string;
  name: string;
  status: 'active' | 'completed' | 'failed' | 'waiting' | 'delayed';
  progress: number;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  processedAt: number | null;
  finishedAt: number | null;
  failedReason: string | null;
  data: Record<string, unknown>;
};

type QueueStats = {
  active: number;
  completed: number;
  failed: number;
  waiting: number;
  delayed: number;
};

const STATUS_ICON: Record<string, JSX.Element> = {
  active:    <Clock size={14} className="text-[#FFB300]" />,
  completed: <CheckCircle size={14} className="text-green-400" />,
  failed:    <XCircle size={14} className="text-red-400" />,
  waiting:   <Clock size={14} className="text-gray-400" />,
  delayed:   <AlertCircle size={14} className="text-blue-400" />,
};

const STATUS_LABEL: Record<string, string> = {
  active: 'Running', completed: 'Done', failed: 'Failed', waiting: 'Waiting', delayed: 'Delayed',
};

function fmtDuration(from: number | null, to: number | null): string {
  if (!from || !to) return '—';
  const ms = to - from;
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

function fmtTs(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString('uk-UA');
}

export default function JobsInspector() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [stats, setStats] = useState<QueueStats | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [selected, setSelected] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get<{ jobs: Job[]; stats: QueueStats }>('/api/v1/jobs');
      setJobs(data.jobs);
      setStats(data.stats);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const filtered = filter === 'all' ? jobs : jobs.filter(j => j.status === filter);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Briefcase size={20} className="text-[#FFB300]" />
          <h2 className="text-xl font-bold text-white">Jobs Inspector</h2>
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-gray-400 hover:text-white border border-[#1F2937] rounded-lg hover:border-[#FFB300]/40 transition-colors disabled:opacity-40"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Оновити
        </button>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-5 gap-3 mb-5">
          {[
            { label: 'Running', val: stats.active, cls: 'text-[#FFB300]' },
            { label: 'Waiting', val: stats.waiting, cls: 'text-gray-400' },
            { label: 'Delayed', val: stats.delayed, cls: 'text-blue-400' },
            { label: 'Done', val: stats.completed, cls: 'text-green-400' },
            { label: 'Failed', val: stats.failed, cls: 'text-red-400' },
          ].map(s => (
            <div key={s.label} className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-3">
              <div className="text-xs text-gray-500">{s.label}</div>
              <div className={`text-xl font-bold ${s.cls}`}>{s.val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex gap-2 mb-4">
        {['all', 'active', 'waiting', 'completed', 'failed'].map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1 text-xs rounded-lg border transition-colors ${
              filter === f
                ? 'bg-[#FFB300]/10 text-[#FFB300] border-[#FFB300]/30'
                : 'text-gray-500 border-[#1F2937] hover:border-gray-600'
            }`}
          >
            {f === 'all' ? 'Всі' : STATUS_LABEL[f]}
          </button>
        ))}
      </div>

      {error && (
        <div className="bg-yellow-500/10 border border-yellow-500/20 text-yellow-400 p-4 rounded-lg mb-4 text-sm">
          {error.includes('REDIS_UNAVAILABLE') || error.includes('NOT_FOUND') || error.includes('404')
            ? 'Інспектор черги недоступний — BullMQ ще не підключений до Redis. Запустіть Redis для активації черги.'
            : error}
        </div>
      )}

      <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg overflow-hidden">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="text-xs uppercase text-gray-500 bg-[#1F2937]/30">
              <th className="px-5 py-3 font-medium">ID</th>
              <th className="px-5 py-3 font-medium">Тип</th>
              <th className="px-5 py-3 font-medium">Статус</th>
              <th className="px-5 py-3 font-medium">Спроби</th>
              <th className="px-5 py-3 font-medium">Створено</th>
              <th className="px-5 py-3 font-medium">Тривалість</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]">
            {loading && !jobs.length && (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-500">Завантаження…</td></tr>
            )}
            {!loading && !error && filtered.length === 0 && (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-500">Задач немає</td></tr>
            )}
            {filtered.map(j => (
              <tr
                key={j.id}
                onClick={() => setSelected(j)}
                className="hover:bg-[#1F2937]/30 cursor-pointer transition-colors"
              >
                <td className="px-5 py-3 text-gray-500 font-mono text-xs">{j.id}</td>
                <td className="px-5 py-3 text-white">{j.name}</td>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-1.5">
                    {STATUS_ICON[j.status] ?? <Clock size={14} className="text-gray-400" />}
                    <span className="text-xs">{STATUS_LABEL[j.status] ?? j.status}</span>
                    {j.status === 'active' && j.progress > 0 && (
                      <span className="text-xs text-gray-500">{j.progress}%</span>
                    )}
                  </div>
                </td>
                <td className="px-5 py-3 text-gray-400 text-xs">{j.attempts}/{j.maxAttempts}</td>
                <td className="px-5 py-3 text-gray-400 text-xs">{fmtTs(j.createdAt)}</td>
                <td className="px-5 py-3 text-gray-400 text-xs">{fmtDuration(j.processedAt, j.finishedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Job detail modal */}
      {selected && (
        <div
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-6 max-w-xl w-full max-h-[80vh] overflow-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                {STATUS_ICON[selected.status]}
                <span className="font-bold text-white">{selected.name}</span>
                <span className="text-gray-500 text-sm font-mono">#{selected.id}</span>
              </div>
              <button onClick={() => setSelected(null)} className="text-gray-500 hover:text-white">✕</button>
            </div>

            {selected.failedReason && (
              <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded mb-4 text-xs font-mono">
                {selected.failedReason}
              </div>
            )}

            <div className="text-xs text-gray-500 mb-2 uppercase tracking-wider">Data</div>
            <pre className="bg-[#0A0E14] border border-[#1F2937] rounded p-3 text-xs text-gray-300 overflow-auto">
              {JSON.stringify(selected.data, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
