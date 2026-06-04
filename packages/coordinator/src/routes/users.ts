import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';

const prisma = new PrismaClient();

const VALID_ROLES = ['ADMIN', 'EDITOR', 'VIEWER'] as const;

export default async function usersRoutes(fastify: FastifyInstance) {
  fastify.addHook('onRequest', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload || payload.role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }
    (request as any).user = payload;
  });

  // Список всіх користувачів зі статистикою
  fastify.get('/', async () => {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        email: true,
        role: true,
        authMethod: true,
        createdAt: true,
        lastLoginAt: true,
        mfaEnabled: true,
        _count: {
          select: {
            ownedManifests: { where: { status: { not: 'TOMBSTONED' } } },
          },
        },
      },
    });

    const storageByUser = await prisma.manifest.groupBy({
      by: ['ownerId'],
      _sum: { totalSize: true },
      where: { status: { not: 'TOMBSTONED' } },
    });
    const storageMap = new Map(storageByUser.map(r => [r.ownerId, Number(r._sum.totalSize ?? 0)]));

    return users.map(u => ({
      id: u.id,
      email: u.email,
      role: u.role,
      authMethod: u.authMethod,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      mfaEnabled: u.mfaEnabled,
      fileCount: u._count.ownedManifests,
      storageUsed: storageMap.get(u.id) ?? 0,
    }));
  });

  // Зміна ролі користувача (не можна змінити власну)
  fastify.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const actor = (request as any).user;

    if (actor.sub === id) {
      return reply.status(400).send({ error: { code: 'CANNOT_CHANGE_OWN_ROLE', message: 'Неможливо змінити власну роль' } });
    }

    const parsed = z.object({ role: z.enum(VALID_ROLES) }).safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });

    // ADMIN роль недоступна OAuth-юзерам: зовнішній провайдер не дає гарантій безпеки
    if (parsed.data.role === 'ADMIN' && user.authMethod !== 'local') {
      return reply.status(400).send({
        error: {
          code: 'OAUTH_CANNOT_BE_ADMIN',
          message: `Неможливо призначити ADMIN OAuth-юзеру (${user.authMethod}). Спочатку перейдіть на local-автентифікацію.`
        }
      });
    }

    await prisma.user.update({ where: { id }, data: { role: parsed.data.role } });

    await AuditService.log({
      userId: actor.sub,
      action: 'admin:user_role_change',
      resource: id,
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
      success: true,
      details: { from: user.role, to: parsed.data.role, targetEmail: user.email },
    });

    return { ok: true };
  });
}
