import { PrismaClient } from '@prisma/client';
import { ConsistentHashRing } from './consistent-hash.js';
import { Replicator } from './replicator.js';

const prisma = new PrismaClient();

// ClusterMap — тонка обгортка навколо таблиці StorageNode + consistent hash ring.
// Всі операції, що змінюють склад кластера, пропускають зміни у ring
// та тригерять re-replication на знепритомленні primary.

export class ClusterMap {
  private static ring = new ConsistentHashRing();
  private static ready = false;

  static async initialize(force = false) {
    if (this.ready && !force) return;
    this.ring = new ConsistentHashRing();
    const nodes = await prisma.storageNode.findMany({ where: { healthy: true } });
    for (const node of nodes) this.ring.addNode(node.id);
    this.ready = true;
  }

  static async registerNode(
    hostname: string,
    port: number,
    capacityBytes: bigint,
    publicCert: string,
  ): Promise<string> {
    const id = `node-${hostname}-${port}`;
    const tempRing = new ConsistentHashRing();
    const tokens = tempRing.addNode(id);

    await prisma.storageNode.upsert({
      where: { id },
      create: {
        id,
        hostname,
        port,
        capacityBytes,
        publicCert,
        vnodeTokens: JSON.stringify(tokens),
        healthy: true,
        lastSeenAt: new Date(),
      },
      update: {
        hostname,
        port,
        capacityBytes,
        publicCert,
        healthy: true,
        lastSeenAt: new Date(),
      },
    });

    // Повертаємо в ring (якщо його там не було)
    await this.initialize(true);
    return id;
  }

  static async markNodeHealthy(nodeId: string, usedBytes: number | null = null) {
    await prisma.storageNode.update({
      where: { id: nodeId },
      data: {
        healthy: true,
        lastSeenAt: new Date(),
        ...(usedBytes !== null ? { usedBytes: BigInt(usedBytes) } : {}),
      },
    });
    await this.initialize(true);
  }

  static async markNodeUnhealthy(nodeId: string) {
    await prisma.storageNode.update({
      where: { id: nodeId },
      data: { healthy: false },
    });
    await this.initialize(true);
    // Фонова re-replication для чанків, де nodeId — primary
    void Replicator.rereplicateFromFailedNode(nodeId).catch(() => undefined);
  }

  static async getPlanForChunk(
    chunkId: string,
    replicas = 3,
  ): Promise<{ primary: string; replicas: string[] }> {
    await this.initialize();
    const nodes = this.ring.getNReplicas(chunkId, replicas);
    if (nodes.length === 0) {
      throw new Error('No healthy storage nodes available in the cluster');
    }
    return { primary: nodes[0], replicas: nodes.slice(1) };
  }

  static async getAllNodes() {
    return prisma.storageNode.findMany({ orderBy: { id: 'asc' } });
  }

  static async getHealthyNodes() {
    return prisma.storageNode.findMany({ where: { healthy: true } });
  }

  static async getNodeById(id: string) {
    return prisma.storageNode.findUnique({ where: { id } });
  }
}
