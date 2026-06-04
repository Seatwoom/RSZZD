import { PrismaClient } from '@prisma/client';
import { ClusterMap } from './cluster-map.js';

const prisma = new PrismaClient();

// Простий health-checker: раз на N мс робить HTTP-запит GET /health кожній
// зареєстрованій storage-ноді. Після 3-х пропусків підряд — mark unhealthy,
// це викликає re-replication (реалізовано в cluster-map).

type Options = {
  intervalMs: number;
  onChange?: (nodeId: string, healthy: boolean) => void;
};

const MISS_LIMIT = 3;

export class HealthChecker {
  private static timer: NodeJS.Timeout | null = null;
  private static misses = new Map<string, number>();

  static start(opts: Options) {
    if (this.timer) return;
    const tick = async () => {
      try {
        const nodes = await prisma.storageNode.findMany();
        await Promise.all(nodes.map(n => this.probe(n, opts)));
      } catch {
        // pass: координатор не падає через помилку пробінгу
      }
    };
    this.timer = setInterval(tick, opts.intervalMs);
    // Перший пробінг одразу
    void tick();
  }

  static stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private static async probe(
    node: { id: string; hostname: string; port: number; healthy: boolean },
    opts: Options,
  ) {
    const url = `http://${node.hostname}:${node.port}/health`;
    let alive = false;
    let usedBytes: number | null = null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        alive = true;
        const body = (await res.json().catch(() => ({}))) as { usedBytes?: number };
        if (typeof body.usedBytes === 'number') usedBytes = body.usedBytes;
      }
    } catch {
      alive = false;
    }

    if (alive) {
      this.misses.set(node.id, 0);
      if (!node.healthy) {
        await ClusterMap.markNodeHealthy(node.id, usedBytes);
        opts.onChange?.(node.id, true);
      } else if (usedBytes !== null) {
        await prisma.storageNode.update({
          where: { id: node.id },
          data: { usedBytes: BigInt(usedBytes), lastSeenAt: new Date() },
        });
      }
    } else {
      const m = (this.misses.get(node.id) || 0) + 1;
      this.misses.set(node.id, m);
      if (node.healthy && m >= MISS_LIMIT) {
        await ClusterMap.markNodeUnhealthy(node.id);
        opts.onChange?.(node.id, false);
      }
    }
  }
}
