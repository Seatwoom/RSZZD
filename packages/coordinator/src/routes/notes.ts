import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';

const prisma = new PrismaClient();

function canWrite(role: string): boolean {
  return role === 'ADMIN' || role === 'EDITOR';
}

export default async function notesRoutes(fastify: FastifyInstance) {
  fastify.addHook('onRequest', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    (request as any).user = payload;
  });

  // Список нотаток: власні + ті де є явний дозвіл != HIDDEN
  fastify.get('/', async (request) => {
    const { sub: userId, role } = (request as any).user;

    if (role === 'ADMIN') {
      const notes = await prisma.note.findMany({
        orderBy: { updatedAt: 'desc' },
        include: { owner: { select: { email: true } } },
      });
      return notes.map(n => ({
        id: n.id, title: n.title, ownerId: n.ownerId, ownerEmail: n.owner.email,
        createdAt: n.createdAt, updatedAt: n.updatedAt, accessLevel: 'READ_WRITE',
      }));
    }

    // Власні нотатки
    const ownNotes = await prisma.note.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
      include: { owner: { select: { email: true } } },
    });

    // Нотатки де є явний дозвіл != HIDDEN
    const sharedPerms = await prisma.notePermission.findMany({
      where: { userId, level: { not: 'HIDDEN' } },
      include: {
        note: { include: { owner: { select: { email: true } } } },
      },
    });

    const ownIds = new Set(ownNotes.map(n => n.id));
    const sharedNotes = sharedPerms
      .filter(p => !ownIds.has(p.noteId))
      .map(p => ({
        id: p.note.id, title: p.note.title, ownerId: p.note.ownerId,
        ownerEmail: p.note.owner.email, createdAt: p.note.createdAt,
        updatedAt: p.note.updatedAt, accessLevel: p.level,
      }));

    return [
      ...ownNotes.map(n => ({
        id: n.id, title: n.title, ownerId: n.ownerId, ownerEmail: n.owner.email,
        createdAt: n.createdAt, updatedAt: n.updatedAt, accessLevel: 'READ_WRITE' as string,
      })),
      ...sharedNotes,
    ].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  });

  // Отримати нотатку
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { sub: userId, role } = (request as any).user;

    const note = await prisma.note.findUnique({
      where: { id },
      include: { owner: { select: { email: true } } },
    });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });

    if (role === 'ADMIN' || note.ownerId === userId) {
      return { ...note, ownerEmail: note.owner.email, accessLevel: 'READ_WRITE' };
    }

    const perm = await prisma.notePermission.findUnique({
      where: { noteId_userId: { noteId: id, userId } },
    });
    if (!perm || perm.level === 'HIDDEN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    return { ...note, ownerEmail: note.owner.email, accessLevel: perm.level };
  });

  // Створити нотатку
  fastify.post('/', async (request, reply) => {
    const { sub: userId, role } = (request as any).user;
    if (!canWrite(role)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Роль VIEWER не може створювати нотатки' } });
    }

    const parsed = z.object({
      title:   z.string().min(1).max(200),
      content: z.string().default(''),
    }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const note = await prisma.note.create({
      data: { title: parsed.data.title, content: parsed.data.content, ownerId: userId },
    });

    await AuditService.log({
      userId, action: 'note_create', resource: note.id,
      ipAddress: request.ip, userAgent: request.headers['user-agent'], success: true,
    });

    return reply.status(201).send(note);
  });

  // Оновити нотатку
  fastify.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { sub: userId, role } = (request as any).user;

    const note = await prisma.note.findUnique({ where: { id } });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });

    if (note.ownerId !== userId && role !== 'ADMIN') {
      const perm = await prisma.notePermission.findUnique({
        where: { noteId_userId: { noteId: id, userId } },
      });
      if (!perm || perm.level !== 'READ_WRITE') {
        return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
      }
    }

    const parsed = z.object({
      title:   z.string().min(1).max(200).optional(),
      content: z.string().optional(),
    }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const updated = await prisma.note.update({ where: { id }, data: parsed.data });

    await AuditService.log({
      userId, action: 'note_update', resource: id,
      ipAddress: request.ip, userAgent: request.headers['user-agent'], success: true,
    });

    return updated;
  });

  // Видалити нотатку
  fastify.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { sub: userId, role } = (request as any).user;

    const note = await prisma.note.findUnique({ where: { id } });
    if (!note) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });
    if (note.ownerId !== userId && role !== 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN' } });
    }

    await prisma.note.delete({ where: { id } });

    await AuditService.log({
      userId, action: 'note_delete', resource: id,
      ipAddress: request.ip, userAgent: request.headers['user-agent'], success: true,
    });

    return { ok: true };
  });
}
