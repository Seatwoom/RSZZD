import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

const QUEUE_NAME = 'argus';
const STATUSES = ['active', 'completed', 'failed', 'waiting', 'delayed'] as const;
type Status = (typeof STATUSES)[number];

let queue: Queue | null = null;
let _available = false;

export async function initQueue(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

  // Перевіряємо доступність Redis без блокуючих ретраїв
  const probe = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 2000,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });

  try {
    await probe.connect();
    await probe.ping();
  } catch {
    _available = false;
    probe.disconnect();
    return;
  }
  probe.disconnect();

  const conn = new Redis(redisUrl, { maxRetriesPerRequest: null });
  conn.on('error', () => { _available = false; });
  conn.on('connect', () => { _available = true; });
  conn.on('close', () => { _available = false; });

  queue = new Queue(QUEUE_NAME, { connection: conn });
  _available = true;
}

export function isQueueAvailable(): boolean {
  return _available && queue !== null;
}

export type JobData = {
  id: string;
  name: string;
  status: Status;
  progress: number;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  processedAt: number | null;
  finishedAt: number | null;
  failedReason: string | null;
  data: Record<string, unknown>;
};

export async function getQueueData(): Promise<{
  jobs: JobData[];
  stats: Record<string, number>;
}> {
  if (!queue) throw new Error('REDIS_UNAVAILABLE');

  const [jobGroups, stats] = await Promise.all([
    Promise.all(
      STATUSES.map(async (status) => {
        const list = await queue!.getJobs([status], 0, 50);
        return list.map((j): JobData => ({
          id: String(j.id ?? ''),
          name: j.name,
          status,
          progress: typeof j.progress === 'number' ? j.progress : 0,
          attempts: j.attemptsMade ?? 0,
          maxAttempts: (j.opts as any)?.attempts ?? 1,
          createdAt: j.timestamp ?? Date.now(),
          processedAt: j.processedOn ?? null,
          finishedAt: j.finishedOn ?? null,
          failedReason: (j as any).failedReason ?? null,
          data: (j.data as Record<string, unknown>) ?? {},
        }));
      }),
    ),
    queue.getJobCounts(...STATUSES),
  ]);

  return {
    jobs: jobGroups.flat().sort((a, b) => b.createdAt - a.createdAt),
    stats,
  };
}
