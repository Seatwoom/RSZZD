import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';

const prisma = new PrismaClient();

// Журнал подій з hash-chain: кожен запис містить хеш попереднього + свого
// payload. Будь-яка зміна минулого рядка інвалідує ланцюжок.

function hashRow(row: {
  userId: string | null;
  action: string;
  resource: string | null;
  ipAddress: string;
  userAgent: string | null;
  success: boolean;
  details: any;
  prevHash: string;
  timestamp: string;
}): string {
  return crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex');
}

export class AuditService {
  static async log(data: {
    userId?: string | null;
    action: string;
    resource?: string | null;
    ipAddress: string;
    userAgent?: string;
    success: boolean;
    details?: any;
  }) {
    return prisma.$transaction(async (tx) => {
      const last = await tx.auditLog.findFirst({ orderBy: { id: 'desc' } });
      const prevHash = last?.currentHash || 'GENESIS';
      const timestamp = new Date().toISOString();
      const payload = {
        userId: data.userId ?? null,
        action: data.action,
        resource: data.resource ?? null,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent ?? null,
        success: data.success,
        details: data.details ?? null,
        prevHash,
        timestamp,
      };
      const currentHash = hashRow(payload);
      return tx.auditLog.create({
        data: {
          userId: data.userId ?? undefined,
          action: data.action,
          resource: data.resource ?? undefined,
          ipAddress: data.ipAddress,
          userAgent: data.userAgent ?? undefined,
          success: data.success,
          details: data.details ? JSON.stringify(data.details) : undefined,
          prevHash,
          currentHash,
        },
      });
    });
  }

  static async verifyIntegrity(): Promise<{ ok: boolean; brokenAt?: number }> {
    const logs = await prisma.auditLog.findMany({ orderBy: { id: 'asc' } });
    let expected = 'GENESIS';
    for (const l of logs) {
      const hash = hashRow({
        userId: l.userId ?? null,
        action: l.action,
        resource: l.resource ?? null,
        ipAddress: l.ipAddress,
        userAgent: l.userAgent ?? null,
        success: l.success,
        details: l.details ? JSON.parse(l.details) : null,
        prevHash: expected,
        timestamp: l.timestamp.toISOString(),
      });
      if (l.prevHash !== expected || l.currentHash !== hash) {
        return { ok: false, brokenAt: l.id };
      }
      expected = hash;
    }
    return { ok: true };
  }

  static async list(limit = 100, offset = 0) {
    const rows = await prisma.auditLog.findMany({
      orderBy: { id: 'desc' },
      take: limit,
      skip: offset,
      include: { user: { select: { email: true } } },
    });
    return rows.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      userId: r.userId,
      userEmail: r.user?.email ?? null,
      action: r.action,
      resource: r.resource,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      success: r.success,
      details: r.details ? safeParse(r.details) : null,
    }));
  }
}

function safeParse(s: string): any {
  try { return JSON.parse(s); } catch { return s; }
}
