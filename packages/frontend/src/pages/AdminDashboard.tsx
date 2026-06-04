import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, HardDrive, Power, Zap } from 'lucide-react';
import { api } from '../api/client.js';
import { connectSocket } from '../ws/socket.js';

type Node = {
  id: string;
  hostname: string;
  port: number;
  healthy: boolean;
  capacityBytes: number;
  usedBytes: number;
  lastSeenAt: string | null;
  url: string;
};
type Shard = { nodeId: string; chunks: number };

function fmt(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(2)} ${units[i]}`;
}

export default function AdminDashboard() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [shards, setShards] = useState<Shard[]>([]);
  const [events, setEvents] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    const [t, s] = await Promise.all([
      api.get<Node[]>('/api/v1/cluster/topology'),
      api.get<Shard[]>('/api/v1/cluster/shards'),
    ]);
    setNodes(t);
    setShards(s);
  }, []);

  useEffect(() => {
    void refresh();
    const s = connectSocket();
    const onUpdate = (payload: Node[]) => {
      setNodes(payload);
      setEvents(ev => [`${new Date().toLocaleTimeString()} — cluster:update (${payload.length} нод)`, ...ev].slice(0, 20));
      void api.get<Shard[]>('/api/v1/cluster/shards').then(setShards).catch(() => undefined);
    };
    s.on('cluster:update', onUpdate);
    const t = setInterval(refresh, 5000);
    return () => {
      s.off('cluster:update', onUpdate);
      clearInterval(t);
    };
  }, [refresh]);

  const shardsByNode = useMemo(() => new Map(shards.map(s => [s.nodeId, s.chunks])), [shards]);

  const killNode = async (id: string) => {
    try {
      await api.post(`/api/v1/cluster/nodes/${id}/kill`, {});
      setEvents(ev => [`${new Date().toLocaleTimeString()} — kill ${id}`, ...ev].slice(0, 20));
      await refresh();
    } catch (e: any) {
      alert(e.message);
    }
  };
  const reviveNode = async (id: string) => {
    try {
      await api.post(`/api/v1/cluster/nodes/${id}/revive`, {});
      setEvents(ev => [`${new Date().toLocaleTimeString()} — revive ${id}`, ...ev].slice(0, 20));
      await refresh();
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold mb-4 text-[#FFB300] flex items-center gap-2"><Activity size={22} /> Cluster Topology</h2>
        {nodes.length === 0 ? (
          <div className="text-gray-500 text-sm">Жодного вузла. Запустіть storage-node інстанси.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {nodes.map(n => {
              const pct = n.capacityBytes > 0 ? (n.usedBytes / n.capacityBytes) * 100 : 0;
              const chunks = shardsByNode.get(n.id) || 0;
              return (
                <div
                  key={n.id}
                  className={`relative p-4 rounded-lg border ${n.healthy ? 'border-green-500/30 bg-green-500/5' : 'border-red-500/40 bg-red-500/5'}`}
                >
                  <div className="absolute top-3 right-3">
                    <span
                      className={`inline-block w-3 h-3 rounded-full ${n.healthy ? 'bg-green-400 animate-pulse' : 'bg-red-400'}`}
                      title={n.healthy ? 'healthy' : 'unhealthy'}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-sm text-gray-400"><HardDrive size={14} /> {n.hostname}:{n.port}</div>
                  <div className="font-mono text-xs text-gray-500 truncate">{n.id}</div>
                  <div className="mt-3 text-xs text-gray-400">Чанків (primary): <span className="text-white">{chunks}</span></div>
                  <div className="mt-1 text-xs text-gray-400">
                    {fmt(n.usedBytes)} / {fmt(n.capacityBytes)} ({pct.toFixed(1)}%)
                  </div>
                  <div className="w-full bg-gray-800 h-1.5 rounded-full mt-1 overflow-hidden">
                    <div className="bg-[#FFB300] h-full" style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                  <div className="mt-3 flex gap-2">
                    {n.healthy ? (
                      <button
                        onClick={() => killNode(n.id)}
                        className="flex items-center gap-1 text-xs px-2 py-1 bg-red-500/20 hover:bg-red-500/30 text-red-300 rounded"
                      >
                        <Power size={12} /> Kill
                      </button>
                    ) : (
                      <button
                        onClick={() => reviveNode(n.id)}
                        className="flex items-center gap-1 text-xs px-2 py-1 bg-green-500/20 hover:bg-green-500/30 text-green-300 rounded"
                      >
                        <Zap size={12} /> Revive
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-lg font-semibold mb-2 text-gray-300">Живі події кластера</h3>
        <div className="bg-[#0F1419] border border-[#1F2937] rounded p-4 font-mono text-xs max-h-64 overflow-y-auto">
          {events.length === 0 ? (
            <div className="text-gray-600">Очікування подій (cluster:update, kill, revive)...</div>
          ) : events.map((e, i) => <div key={i} className="text-gray-400">{e}</div>)}
        </div>
      </div>
    </div>
  );
}
