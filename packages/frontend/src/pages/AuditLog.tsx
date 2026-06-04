import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../store/auth.js';

type Row = {
  id: number;
  timestamp: string;
  userId: string | null;
  userEmail: string | null;
  action: string;
  resource: string | null;
  ipAddress: string;
  success: boolean;
};

export default function AuditLog() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [integrity, setIntegrity] = useState<{ ok: boolean; brokenAt?: number } | null>(null);

  useEffect(() => {
    void api.get<Row[]>('/api/v1/audit?limit=200').then(setRows);
    if (user?.role === 'ADMIN') {
      void api.get<{ ok: boolean; brokenAt?: number }>('/api/v1/audit/verify').then(setIntegrity);
    }
  }, [user?.role]);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-bold text-[#FFB300]">Audit Log</h2>
        {integrity && (
          <span className={`px-3 py-1 rounded text-xs font-medium ${integrity.ok ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-500'}`}>
            Integrity: {integrity.ok ? 'OK (hash-chain валідний)' : `ЗЛАМАНО на id=${integrity.brokenAt}`}
          </span>
        )}
      </div>
      <div className="bg-[#0F1419] rounded-lg border border-[#1F2937] overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[#1F2937]/50 text-xs uppercase text-gray-400">
              <th className="px-4 py-3 text-left">Час</th>
              <th className="px-4 py-3 text-left">Дія</th>
              <th className="px-4 py-3 text-left">Email</th>
              <th className="px-4 py-3 text-left">Ресурс</th>
              <th className="px-4 py-3 text-left">IP</th>
              <th className="px-4 py-3 text-left">Статус</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]">
            {rows.map(r => (
              <tr key={r.id}>
                <td className="px-4 py-2 text-gray-400 text-xs">{new Date(r.timestamp).toLocaleString()}</td>
                <td className="px-4 py-2 text-white font-medium">{r.action}</td>
                <td className="px-4 py-2 text-gray-400 font-mono text-xs">{r.userEmail || r.userId || '-'}</td>
                <td className="px-4 py-2 text-gray-400 font-mono text-xs truncate max-w-xs">{r.resource || '-'}</td>
                <td className="px-4 py-2 text-gray-400 text-xs">{r.ipAddress}</td>
                <td className="px-4 py-2">
                  <span className={r.success ? 'text-green-500' : 'text-red-500'}>
                    {r.success ? 'ok' : 'fail'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
