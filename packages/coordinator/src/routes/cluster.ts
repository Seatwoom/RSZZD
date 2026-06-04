import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { ClusterMap } from '../services/cluster-map.js';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';
import { emitClusterUpdate } from '../ws/ui-events.js';

const prisma = new PrismaClient();

type NodeOut = {
  id: string;
  hostname: string;
  port: number;
  healthy: boolean;
  capacityBytes: number;
  usedBytes: number;
  registeredAt: Date;
  lastSeenAt: Date | null;
  url: string;
};

export default async function clusterRoutes(fastify: FastifyInstance) {
  // Реєстрація storage-ноди (у проді — захищено mTLS; у dev — вільний доступ з localhost)
  fastify.post('/nodes/register', async (request, reply) => {
    const body = request.body as Partial<{
      hostname: string;
      port: number;
      capacityBytes: number | string;
      publicCert: string;
    }>;
    if (!body.hostname || !body.port || !body.capacityBytes) {
      return reply.status(400).send({ error: { code: 'INVALID_REGISTRATION' } });
    }
    const nodeId = await ClusterMap.registerNode(
      body.hostname,
      body.port,
      BigInt(body.capacityBytes),
      body.publicCert || '',
    );
    void emitClusterUpdate().catch(() => undefined);
    return { ok: true, nodeId };
  });

  // Публічний список вузлів для клієнта: URL для завантаження/запиту чанків.
  // Клієнт потребує цих адрес — вони не є секретом (у проді доступ лише через
  // Edge Router, але для dev/демо віддаємо напряму).
  fastify.get('/nodes', async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const nodes = await ClusterMap.getAllNodes();
    const out: NodeOut[] = nodes.map(n => ({
      id: n.id,
      hostname: n.hostname,
      port: n.port,
      healthy: n.healthy,
      capacityBytes: Number(n.capacityBytes),
      usedBytes: Number(n.usedBytes),
      registeredAt: n.registeredAt,
      lastSeenAt: n.lastSeenAt,
      url: `http://${n.hostname}:${n.port}`,
    }));
    return out;
  });

  // Admin: повна топологія
  fastify.register(async (admin) => {
    admin.addHook('onRequest', async (request, reply) => {
      const payload = getAdmin(request, reply);
      if (!payload) return;
      (request as any).user = payload;
    });

    admin.get('/topology', async () => {
      const nodes = await ClusterMap.getAllNodes();
      return nodes.map(n => ({
        id: n.id,
        hostname: n.hostname,
        port: n.port,
        healthy: n.healthy,
        capacityBytes: Number(n.capacityBytes),
        usedBytes: Number(n.usedBytes),
        registeredAt: n.registeredAt,
        lastSeenAt: n.lastSeenAt,
        url: `http://${n.hostname}:${n.port}`,
      }));
    });

    // Kill Node: демо-кнопка — імітує падіння вузла (mark unhealthy + re-replicate)
    admin.post('/nodes/:id/kill', async (request, reply) => {
      const { id } = request.params as { id: string };
      const node = await ClusterMap.getNodeById(id);
      if (!node) return reply.status(404).send({ error: { code: 'NODE_NOT_FOUND' } });
      await ClusterMap.markNodeUnhealthy(id);
      await AuditService.log({
        userId: (request as any).user.sub,
        action: 'node_kill',
        resource: id,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
        success: true,
      });
      void emitClusterUpdate().catch(() => undefined);
      return { ok: true, nodeId: id };
    });

    admin.post('/nodes/:id/revive', async (request, reply) => {
      const { id } = request.params as { id: string };
      const node = await ClusterMap.getNodeById(id);
      if (!node) return reply.status(404).send({ error: { code: 'NODE_NOT_FOUND' } });
      await ClusterMap.markNodeHealthy(id);
      await AuditService.log({
        userId: (request as any).user.sub,
        action: 'node_revive',
        resource: id,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
        success: true,
      });
      void emitClusterUpdate().catch(() => undefined);
      return { ok: true, nodeId: id };
    });

    // Карта шардів: скільки чанків на якій ноді (primary) — для демо ShardMap
    admin.get('/shards', async () => {
      const grouped = await prisma.chunk.groupBy({
        by: ['primaryNodeId'],
        _count: { _all: true },
      });
      return grouped.map(g => ({ nodeId: g.primaryNodeId, chunks: g._count._all }));
    });
  });
}

function requireAuth(request: any, reply: any) {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    return null;
  }
  const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
  if (!payload) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    return null;
  }
  request.user = payload;
  return payload;
}

function getAdmin(request: any, reply: any) {
  const payload = requireAuth(request, reply);
  if (!payload) return null;
  if (payload.role !== 'ADMIN') {
    reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    return null;
  }
  return payload;
}
