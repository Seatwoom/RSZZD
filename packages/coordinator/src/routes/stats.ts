import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { JwtService } from '../services/jwt.js';
import { ClusterMap } from '../services/cluster-map.js';

const prisma = new PrismaClient();

export default async function statsRoutes(fastify: FastifyInstance) {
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
    const now = new Date();
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const since7d  = new Date(now.getTime() - 7  * 24 * 60 * 60 * 1000);

    if (role === 'ADMIN') {
      const [
        totalUsers,
        activeToday,
        totalFiles,
        storageAgg,
        notesCount,
        recentAudit,
        nodes,
      ] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { lastLoginAt: { gte: since24h } } }),
        prisma.manifest.count({ where: { status: { not: 'TOMBSTONED' } } }),
        prisma.manifest.aggregate({
          _sum: { totalSize: true },
          where: { status: { not: 'TOMBSTONED' } },
        }),
        prisma.note.count(),
        prisma.auditLog.findMany({
          take: 8,
          orderBy: { timestamp: 'desc' },
          include: { user: { select: { email: true } } },
        }),
        ClusterMap.getAllNodes(),
      ]);

      const healthyNodes = nodes.filter(n => n.healthy).length;

      // Активність за останні 7 днів: кількість подій по датах
      const auditByDay = await prisma.auditLog.groupBy({
        by: ['timestamp'],
        _count: { id: true },
        where: { timestamp: { gte: since7d } },
      });
      const dayMap: Record<string, number> = {};
      for (const row of auditByDay) {
        const day = row.timestamp.toISOString().slice(0, 10);
        dayMap[day] = (dayMap[day] || 0) + row._count.id;
      }
      const activityChart = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(now.getTime() - (6 - i) * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        return { date: key, count: dayMap[key] || 0 };
      });

      // Розподіл ролей
      const byRole = await prisma.user.groupBy({ by: ['role'], _count: { id: true } });
      const roleDistribution = Object.fromEntries(byRole.map(r => [r.role, r._count.id]));

      return {
        role: 'ADMIN',
        totalUsers,
        activeToday,
        totalFiles,
        totalStorage: Number(storageAgg._sum.totalSize ?? 0),
        notesCount,
        healthyNodes,
        totalNodes: nodes.length,
        roleDistribution,
        activityChart,
        recentAudit: recentAudit.map(e => ({
          id: e.id,
          action: e.action,
          userEmail: e.user?.email ?? 'system',
          success: e.success,
          timestamp: e.timestamp,
          resource: e.resource,
        })),
      };
    }

    if (role === 'EDITOR') {
      const [
        ownFiles,
        storageAgg,
        ownNotes,
        sharedFiles,
        sharedNotes,
        recentUploads,
      ] = await Promise.all([
        prisma.manifest.count({ where: { ownerId: userId, status: { not: 'TOMBSTONED' } } }),
        prisma.manifest.aggregate({
          _sum: { totalSize: true },
          where: { ownerId: userId, status: { not: 'TOMBSTONED' } },
        }),
        prisma.note.count({ where: { ownerId: userId } }),
        prisma.filePermission.count({ where: { userId, level: { not: 'HIDDEN' } } }),
        prisma.notePermission.count({ where: { userId, level: { not: 'HIDDEN' } } }),
        prisma.manifest.findMany({
          where: { ownerId: userId, status: { not: 'TOMBSTONED' } },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, filename: true, totalSize: true, status: true, createdAt: true },
        }),
      ]);

      const quota = Number(process.env.USER_QUOTA_BYTES || 5 * 1024 * 1024 * 1024);
      const used  = Number(storageAgg._sum.totalSize ?? 0);

      return {
        role: 'EDITOR',
        ownFiles,
        ownStorage: used,
        quota,
        quotaPct: quota > 0 ? Math.round((used / quota) * 100) : 0,
        ownNotes,
        sharedFiles,
        sharedNotes,
        recentUploads: recentUploads.map(f => ({
          id: f.id,
          filename: f.filename,
          totalSize: Number(f.totalSize),
          status: f.status,
          createdAt: f.createdAt,
        })),
      };
    }

    // VIEWER
    const [
      accessibleFiles,
      accessibleNotes,
      recentActivity,
    ] = await Promise.all([
      prisma.filePermission.count({ where: { userId, level: { not: 'HIDDEN' } } }),
      prisma.notePermission.count({ where: { userId, level: { not: 'HIDDEN' } } }),
      prisma.auditLog.findMany({
        where: { userId },
        orderBy: { timestamp: 'desc' },
        take: 5,
        select: { id: true, action: true, success: true, timestamp: true, resource: true },
      }),
    ]);

    return {
      role: 'VIEWER',
      accessibleFiles,
      accessibleNotes,
      recentActivity,
    };
  });
}
