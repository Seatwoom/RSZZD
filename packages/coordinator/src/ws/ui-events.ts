import type { Server as HttpServer } from 'http';
import { Server as IOServer, Socket } from 'socket.io';
import { PrismaClient } from '@prisma/client';
import { JwtService } from '../services/jwt.js';

const prisma = new PrismaClient();
let io: IOServer | null = null;

export function registerSocketIo(httpServer: HttpServer): IOServer {
  io = new IOServer(httpServer, {
    cors: { origin: true, credentials: true },
    path: '/socket.io/',
  });

  io.use((socket: Socket, next) => {
    // Токен з handshake.auth.token або query.token
    const token: string | undefined = socket.handshake.auth?.token || socket.handshake.query?.token as any;
    if (!token) return next(new Error('UNAUTHORIZED'));
    const payload = JwtService.verifyAccessToken(token);
    if (!payload) return next(new Error('UNAUTHORIZED'));
    (socket.data as any).user = payload;
    next();
  });

  io.on('connection', (socket) => {
    const user = (socket.data as any).user;
    socket.join(`user:${user.sub}`);
    if (user.role === 'ADMIN') socket.join('admins');
  });

  return io;
}

export async function emitClusterUpdate(): Promise<void> {
  if (!io) return;
  const nodes = await prisma.storageNode.findMany();
  const snapshot = nodes.map(n => ({
    id: n.id,
    hostname: n.hostname,
    port: n.port,
    healthy: n.healthy,
    capacityBytes: Number(n.capacityBytes),
    usedBytes: Number(n.usedBytes),
    lastSeenAt: n.lastSeenAt,
  }));
  io.to('admins').emit('cluster:update', snapshot);
}

export function emitJobProgress(payload: { jobId: string; status: string; progress?: number; message?: string }) {
  io?.to('admins').emit('job:progress', payload);
}
