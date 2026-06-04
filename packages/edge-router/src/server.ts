import http from 'http';
import proxy from 'http2-proxy';
import { pino } from 'pino';

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

// Edge Router — балансувальник між N інстансами координатора.
// Для dev за замовчуванням один бек; у splitstate-режимі можна вказати
// COORDINATORS=host1:9000,host2:9000 — тоді працює least-connections.

type Backend = { host: string; port: number; active: number; healthy: boolean };

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 18443;

function parseBackends(): Backend[] {
  const list = (process.env.COORDINATORS ||
    `${process.env.COORDINATOR_HOST || 'localhost'}:${process.env.COORDINATOR_PORT || '19000'}`)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return list.map(s => {
    const [host, p] = s.split(':');
    return { host, port: parseInt(p, 10), active: 0, healthy: true };
  });
}

const backends: Backend[] = parseBackends();

function pickBackend(): Backend | null {
  const healthy = backends.filter(b => b.healthy);
  if (healthy.length === 0) return null;
  return healthy.reduce((a, b) => (a.active <= b.active ? a : b));
}

async function probe(b: Backend): Promise<void> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1000);
    const res = await fetch(`http://${b.host}:${b.port}/health/live`, { signal: ctrl.signal });
    clearTimeout(t);
    b.healthy = res.ok;
  } catch {
    b.healthy = false;
  }
}

setInterval(() => { backends.forEach(b => { void probe(b); }); }, 3000);
backends.forEach(b => { void probe(b); });

const server = http.createServer((req, res) => {
  const b = pickBackend();
  if (!b) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'NO_BACKEND' } }));
    return;
  }
  b.active++;
  res.on('close', () => { b.active = Math.max(0, b.active - 1); });
  proxy.web(req, res, { hostname: b.host, port: b.port }, (err) => {
    if (err) {
      logger.error({ err: err.message }, 'proxy web error');
      if (!res.headersSent) {
        res.statusCode = 502;
        res.end('bad gateway');
      }
    }
  });
});

server.on('upgrade', (req, socket, head) => {
  const b = pickBackend();
  if (!b) {
    socket.destroy();
    return;
  }
  b.active++;
  socket.on('close', () => { b.active = Math.max(0, b.active - 1); });
  proxy.ws(req, socket as any, head, { hostname: b.host, port: b.port }, (err: any) => {
    if (err) {
      logger.error({ err: err.message }, 'proxy ws error');
      socket.destroy();
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  logger.info(`Edge Router on :${PORT} -> [${backends.map(b => `${b.host}:${b.port}`).join(', ')}]`);
});
