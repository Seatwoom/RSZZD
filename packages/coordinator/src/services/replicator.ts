import { PrismaClient } from "@prisma/client";
import { ConsistentHashRing } from "./consistent-hash.js";

const prisma = new PrismaClient();

// Re-replication: коли primary-вузол падає, для кожного чанку, чий primary — цей
// вузол, обираємо нового primary з живих реплік, копіюємо чанк на новий вузол
// (якщо потрібно) та оновлюємо мапу.

export class Replicator {
  static async rereplicateFromFailedNode(
    failedNodeId: string,
  ): Promise<{ moved: number; failed: number }> {
    const healthyNodes = await prisma.storageNode.findMany({
      where: { healthy: true },
    });
    if (healthyNodes.length === 0) return { moved: 0, failed: 0 };

    const ring = new ConsistentHashRing();
    for (const n of healthyNodes) ring.addNode(n.id);

    const nodeById = new Map(healthyNodes.map((n) => [n.id, n] as const));

    const affected = await prisma.chunk.findMany({
      where: { primaryNodeId: failedNodeId },
    });
    let moved = 0;
    let failed = 0;

    for (const chunk of affected) {
      const replicas: string[] = safeParse(chunk.replicaNodeIds);
      // Обираємо нові вузли згідно з новим станом ring (з 3 реплік)
      const plan = ring.getNReplicas(chunk.id, 3);
      if (plan.length === 0) {
        failed++;
        continue;
      }
      const newPrimary = plan[0];
      const newReplicas = plan.slice(1);

      // Джерело, з якого беремо чанк: будь-яка жива репліка
      const source = replicas.find((r) => nodeById.has(r));
      if (!source) {
        failed++;
        continue;
      }

      const srcNode = nodeById.get(source)!;
      const dstNode = nodeById.get(newPrimary);
      if (!dstNode) {
        failed++;
        continue;
      }

      // Якщо новий primary уже має цей чанк (наприклад, він був у replicas) — skip copy
      const needsCopy = newPrimary !== source && !replicas.includes(newPrimary);
      if (needsCopy) {
        try {
          const res = await fetch(
            `http://${dstNode.hostname}:${dstNode.port}/chunks/${chunk.id}/pull`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sourceUrl: `http://${srcNode.hostname}:${srcNode.port}/chunks/${chunk.id}`,
                sha256: chunk.sha256,
              }),
            },
          );
          if (!res.ok) {
            failed++;
            continue;
          }
        } catch {
          failed++;
          continue;
        }
      }

      // Для replicas також забезпечуємо копію (best-effort)
      for (const rId of newReplicas) {
        if (rId === source || replicas.includes(rId)) continue;
        const rNode = nodeById.get(rId);
        if (!rNode) continue;
        try {
          await fetch(
            `http://${rNode.hostname}:${rNode.port}/chunks/${chunk.id}/pull`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sourceUrl: `http://${srcNode.hostname}:${srcNode.port}/chunks/${chunk.id}`,
                sha256: chunk.sha256,
              }),
            },
          );
        } catch {}
      }

      await prisma.chunk.update({
        where: { id: chunk.id },
        data: {
          primaryNodeId: newPrimary,
          replicaNodeIds: JSON.stringify(newReplicas),
        },
      });
      moved++;
    }

    return { moved, failed };
  }
}

function safeParse(s: string): string[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
