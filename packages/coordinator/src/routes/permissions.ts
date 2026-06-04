import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';

const prisma = new PrismaClient();

const LEVELS = ['READ_WRITE', 'READ_ONLY', 'HIDDEN'] as const;

export default async function permissionsRoutes(fastify: FastifyInstance) {
  fastify.addHook('onRequest', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    (request as any).user = payload;
  });

  // --- FILE PERMISSIONS ---

  fastify.get('/files/:manifestId', async (request, reply) => {
    const { manifestId } = request.params as { manifestId: string };
    const { sub: userId, role } = (request as any).user;

    const manifest = await prisma.manifest.findUnique({ where: { id: manifestId } });
    if (!manifest || manifest.status === 'TOMBSTONED') {
      return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    }
    if (manifest.ownerId !== userId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    const perms = await prisma.filePermission.findMany({
      where: { manifestId },
      include: { user: { select: { id: true, email: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return perms.map(p => ({
      id: p.id,
      userId: p.userId,
      email: p.user.email,
      userRole: p.user.role,
      level: p.level,
      grantedBy: p.grantedBy,
      createdAt: p.createdAt,
    }));
  });

  fastify.put('/files/:manifestId', async (request, reply) => {
    const { manifestId } = request.params as { manifestId: string };
    const { sub: actorId, role } = (request as any).user;

    const manifest = await prisma.manifest.findUnique({ where: { id: manifestId } });
    if (!manifest || manifest.status === 'TOMBSTONED') {
      return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    }
    if (manifest.ownerId !== actorId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    const parsed = z.object({
      userId: z.string().min(1),
      level: z.enum(LEVELS),
    }).safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }
    const { userId: targetId, level } = parsed.data;

    if (targetId === manifest.ownerId) {
      return reply.status(400).send({ error: { code: 'CANNOT_RESTRICT_OWNER' } });
    }

    const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
    if (!targetUser) return reply.status(404).send({ error: { code: 'USER_NOT_FOUND' } });

    await prisma.filePermission.upsert({
      where: { manifestId_userId: { manifestId, userId: targetId } },
      update: { level, grantedBy: actorId },
      create: { manifestId, userId: targetId, level, grantedBy: actorId },
    });

    await AuditService.log({
      userId: actorId,
      action: 'file_permission_set',
      resource: manifestId,
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
      success: true,
      details: { targetUserId: targetId, level },
    });

    return { ok: true };
  });

  fastify.delete('/files/:manifestId/:targetUserId', async (request, reply) => {
    const { manifestId, targetUserId } = request.params as { manifestId: string; targetUserId: string };
    const { sub: actorId, role } = (request as any).user;

    const manifest = await prisma.manifest.findUnique({ where: { id: manifestId } });
    if (!manifest || manifest.status === 'TOMBSTONED') {
      return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    }
    if (manifest.ownerId !== actorId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    await prisma.filePermission.deleteMany({ where: { manifestId, userId: targetUserId } });

    await AuditService.log({
      userId: actorId,
      action: 'file_permission_revoke',
      resource: manifestId,
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
      success: true,
      details: { targetUserId },
    });

    return { ok: true };
  });

  // --- NOTE PERMISSIONS ---

  fastify.get('/notes/:noteId', async (request, reply) => {
    const { noteId } = request.params as { noteId: string };
    const { sub: userId, role } = (request as any).user;

    const note = await prisma.note.findUnique({ where: { id: noteId } });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    if (note.ownerId !== userId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    const perms = await prisma.notePermission.findMany({
      where: { noteId },
      include: { user: { select: { id: true, email: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return perms.map(p => ({
      id: p.id,
      userId: p.userId,
      email: p.user.email,
      userRole: p.user.role,
      level: p.level,
      grantedBy: p.grantedBy,
      createdAt: p.createdAt,
    }));
  });

  fastify.put('/notes/:noteId', async (request, reply) => {
    const { noteId } = request.params as { noteId: string };
    const { sub: actorId, role } = (request as any).user;

    const note = await prisma.note.findUnique({ where: { id: noteId } });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    if (note.ownerId !== actorId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    const parsed = z.object({
      userId: z.string().min(1),
      level: z.enum(LEVELS),
    }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const { userId: targetId, level } = parsed.data;

    if (targetId === note.ownerId) {
      return reply.status(400).send({ error: { code: 'CANNOT_RESTRICT_OWNER' } });
    }

    const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
    if (!targetUser) return reply.status(404).send({ error: { code: 'USER_NOT_FOUND' } });

    await prisma.notePermission.upsert({
      where: { noteId_userId: { noteId, userId: targetId } },
      update: { level, grantedBy: actorId },
      create: { noteId, userId: targetId, level, grantedBy: actorId },
    });

    return { ok: true };
  });

  fastify.delete('/notes/:noteId/:targetUserId', async (request, reply) => {
    const { noteId, targetUserId } = request.params as { noteId: string; targetUserId: string };
    const { sub: actorId, role } = (request as any).user;

    const note = await prisma.note.findUnique({ where: { id: noteId } });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    if (note.ownerId !== actorId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    await prisma.notePermission.deleteMany({ where: { noteId, userId: targetUserId } });
    return { ok: true };
  });
}
