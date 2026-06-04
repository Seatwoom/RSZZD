import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';

const prisma = new PrismaClient();

export default async function auditRoutes(fastify: FastifyInstance) {
  fastify.addHook('onRequest', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    (request as any).user = payload;
  });

  fastify.get('/', async (request) => {
    const { sub: userId, role } = (request as any).user;
    const q = request.query as { limit?: string; offset?: string; action?: string };
    const limit  = Math.min(parseInt(q.limit  || '100', 10) || 100, 500);
    const offset = parseInt(q.offset || '0', 10) || 0;

    // ADMIN — повний лог; решта — тільки власні події
    if (role === 'ADMIN') {
      return AuditService.list(limit, offset);
    }

    const events = await prisma.auditLog.findMany({
      where: { userId, ...(q.action ? { action: q.action } : {}) },
      orderBy: { timestamp: 'desc' },
      take: limit,
      skip: offset,
      include: { user: { select: { email: true } } },
    });

    return events.map(e => ({
      id: e.id,
      timestamp: e.timestamp,
      action: e.action,
      resource: e.resource,
      success: e.success,
      userEmail: e.user?.email ?? null,
      ipAddress: e.ipAddress,
    }));
  });

  // Перевірка цілісності — тільки ADMIN
  fastify.get('/verify', async (request, reply) => {
    const { role } = (request as any).user;
    if (role !== 'ADMIN') return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    return AuditService.verifyIntegrity();
  });
}
