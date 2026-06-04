import { FastifyInstance } from 'fastify';
import { JwtService } from '../services/jwt.js';
import { isQueueAvailable, getQueueData } from '../services/queue.js';

export default async function jobsRoutes(fastify: FastifyInstance) {
  fastify.addHook('onRequest', async (request, reply) => {
    const auth = request.headers.authorization;
    if (!auth?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(auth.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    if (payload.role !== 'ADMIN') return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    (request as any).user = payload;
  });

  fastify.get('/', async (_req, reply) => {
    if (!isQueueAvailable()) {
      return reply.status(503).send({
        error: {
          code: 'REDIS_UNAVAILABLE',
          message: 'BullMQ не підключений до Redis. Запустіть Redis для активації черги.',
        },
      });
    }
    try {
      return await getQueueData();
    } catch {
      return reply.status(503).send({
        error: {
          code: 'REDIS_UNAVAILABLE',
          message: 'BullMQ не підключений до Redis. Запустіть Redis для активації черги.',
        },
      });
    }
  });
}
