import Fastify from 'fastify';
import cors from '@fastify/cors';
import authRoutes from './routes/auth.js';
import filesRoutes from './routes/files.js';
import clusterRoutes from './routes/cluster.js';
import auditRoutes from './routes/audit.js';
import usersRoutes from './routes/users.js';
import oauthRoutes from './routes/oauth.js';
import permissionsRoutes from './routes/permissions.js';
import notesRoutes from './routes/notes.js';
import statsRoutes from './routes/stats.js';
import jobsRoutes from './routes/jobs.js';
import { registerSocketIo, emitClusterUpdate } from './ws/ui-events.js';
import { HealthChecker } from './services/health-checker.js';
import { ManifestSigner } from './services/manifest-signer.js';
import { initQueue } from './services/queue.js';

export const server = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  bodyLimit: 32 * 1024 * 1024,
  // http2 + mTLS у проді; у dev HTTP/1 без сертифікатів
});

server.register(cors, {
  origin: (origin, cb) => cb(null, true),
  credentials: true,
});

// Маршрути API
server.register(authRoutes, { prefix: '/api/v1/auth' });
server.register(filesRoutes, { prefix: '/api/v1/files' });
server.register(clusterRoutes, { prefix: '/api/v1/cluster' });
server.register(auditRoutes, { prefix: '/api/v1/audit' });
server.register(usersRoutes, { prefix: '/api/v1/users' });
server.register(oauthRoutes, { prefix: '/api/v1/auth/oauth' });
server.register(permissionsRoutes, { prefix: '/api/v1/permissions' });
server.register(notesRoutes, { prefix: '/api/v1/notes' });
server.register(statsRoutes, { prefix: '/api/v1/stats' });
server.register(jobsRoutes,  { prefix: '/api/v1/jobs' });

// Публічний ключ координатора (Ed25519) для верифікації підписів маніфестів на клієнті
server.get('/api/v1/public-key', async () => {
  return { algo: 'Ed25519', publicKey: ManifestSigner.getPublicKeyHex() };
});

// Health check
server.get('/health/live', async () => ({ status: 'UP' }));
server.get('/health/ready', async () => ({ status: 'READY' }));

const start = async () => {
  try {
    ManifestSigner.init();
    await initQueue();

    const port = process.env.PORT ? parseInt(process.env.PORT) : 19000;
    await server.listen({ port, host: '0.0.0.0' });

    registerSocketIo(server.server as any);

    HealthChecker.start({
      intervalMs: 2000,
      onChange: () => emitClusterUpdate().catch(() => undefined),
    });

    server.log.info(`Coordinator started on port ${port}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
};

async function shutdown(signal: string) {
  server.log.info(`Received ${signal}, shutting down...`);
  HealthChecker.stop();
  await server.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

start();
