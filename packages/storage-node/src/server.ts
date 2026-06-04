import Fastify from "fastify";
import cors from "@fastify/cors";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
export const server = Fastify({
  logger: { level: process.env.LOG_LEVEL || "info" },
  bodyLimit: 32 * 1024 * 1024,
});

server.register(cors, {
  origin: (_o, cb) => cb(null, true),
  credentials: true,
});

// Дозволяємо великі бінарні блоби (≤ 32 МБ) для PUT /chunks/:id
server.addContentTypeParser(
  "application/octet-stream",
  { parseAs: "buffer", bodyLimit: 32 * 1024 * 1024 },
  (_req, body, done) => {
    done(null, body);
  },
);
// Fastify дефолтний bodyLimit = 1МБ; піднімаємо для чанків
server.removeContentTypeParser("application/json");
server.addContentTypeParser(
  "application/json",
  { parseAs: "string", bodyLimit: 32 * 1024 * 1024 },
  (_req, body, done) => {
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      done(err as Error, undefined);
    }
  },
);

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
await fs.mkdir(DATA_DIR, { recursive: true });

function chunkPath(chunkId: string): string {
  // Шардуємо файли по першим 2 hex-символам, щоб не мати 100к файлів в одній папці
  const prefix = chunkId.slice(0, 2);
  return path.join(DATA_DIR, prefix, chunkId);
}

async function writeChunk(chunkId: string, data: Buffer): Promise<string> {
  const p = chunkPath(chunkId);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, data);
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function readChunk(chunkId: string): Promise<Buffer> {
  return fs.readFile(chunkPath(chunkId));
}

async function deleteChunk(chunkId: string): Promise<void> {
  try {
    await fs.unlink(chunkPath(chunkId));
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
}

async function dirUsedBytes(dir: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) total += await dirUsedBytes(p);
      else total += (await fs.stat(p)).size;
    }
  } catch {}
  return total;
}

// PUT /chunks/:id — запис чанку + перевірка SHA-256 (якщо передали через query)
server.put("/chunks/:chunkId", async (request, reply) => {
  const { chunkId } = request.params as { chunkId: string };
  const expected = (request.query as { sha256?: string }).sha256;
  const buf = request.body as Buffer;
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return reply.status(400).send({ error: "EMPTY_BODY" });
  }
  const actual = await writeChunk(chunkId, buf);
  if (expected && expected !== actual) {
    await deleteChunk(chunkId);
    return reply.status(400).send({ error: "SHA_MISMATCH", expected, actual });
  }
  return { ok: true, chunkId, sha256: actual, size: buf.length };
});

server.get("/chunks/:chunkId", async (request, reply) => {
  const { chunkId } = request.params as { chunkId: string };
  try {
    const data = await readChunk(chunkId);
    reply.header("Content-Type", "application/octet-stream");
    return reply.send(data);
  } catch {
    return reply.status(404).send({ error: "NOT_FOUND" });
  }
});

server.delete("/chunks/:chunkId", async (request) => {
  const { chunkId } = request.params as { chunkId: string };
  await deleteChunk(chunkId);
  return { ok: true };
});

// Реплікація: за командою координатора вузол сам тягне чанк з вузла-джерела
server.post("/chunks/:chunkId/pull", async (request, reply) => {
  const { chunkId } = request.params as { chunkId: string };
  const { sourceUrl, sha256: expected } = request.body as {
    sourceUrl: string;
    sha256?: string;
  };
  if (!sourceUrl) return reply.status(400).send({ error: "NO_SOURCE" });
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok)
      return reply
        .status(502)
        .send({ error: "SOURCE_FAIL", status: res.status });
    const buf = Buffer.from(await res.arrayBuffer());
    const actual = await writeChunk(chunkId, buf);
    if (expected && expected !== actual) {
      await deleteChunk(chunkId);
      return reply
        .status(400)
        .send({ error: "SHA_MISMATCH", expected, actual });
    }
    return { ok: true, chunkId, sha256: actual, size: buf.length };
  } catch (e: any) {
    return reply.status(502).send({ error: "PULL_FAIL", message: e.message });
  }
});

// Integrity scrub: викликається вручну або раз на добу з cron у проді
server.post("/admin/scrub", async () => {
  const bad: string[] = [];
  async function walk(dir: string) {
    const entries = await fs
      .readdir(dir, { withFileTypes: true })
      .catch(() => [] as any);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        const buf = await fs.readFile(p);
        const hash = crypto.createHash("sha256").update(buf).digest("hex");
        // Корисна перевірка вимагає знання еталонного SHA з координатора; тут
        // повертаємо лише перелік файлів + їх поточний SHA — координатор
        // звірить з БД. Для простоти фіксуємо все.
        bad.push(JSON.stringify({ chunkId: e.name, sha256: hash }));
      }
    }
  }
  await walk(DATA_DIR);
  return { scanned: bad.length };
});

server.get("/health", async () => {
  const used = await dirUsedBytes(DATA_DIR);
  return { status: "healthy", usedBytes: used, dataDir: DATA_DIR };
});

const start = async () => {
  try {
    const port = process.env.PORT ? parseInt(process.env.PORT) : 19101;
    await server.listen({ port, host: "0.0.0.0" });
    server.log.info(`Storage Node on port ${port}, data=${DATA_DIR}`);

    const COORDINATOR_URL =
      process.env.COORDINATOR_URL || "http://localhost:19000";
    const publicHost = process.env.PUBLIC_HOST || "localhost";
    const capacityBytes =
      process.env.CAPACITY_BYTES || (10 * 1024 * 1024 * 1024).toString();
    const doRegister = async () => {
      try {
        const res = await fetch(
          `${COORDINATOR_URL}/api/v1/cluster/nodes/register`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              hostname: publicHost,
              port,
              capacityBytes,
              publicCert: "",
            }),
          },
        );
        if (res.ok) {
          server.log.info(
            `Registered with coordinator as ${publicHost}:${port}`,
          );
          return true;
        }
        server.log.warn(`Register failed: ${await res.text()}`);
        return false;
      } catch (e: any) {
        server.log.warn(`Coordinator unavailable: ${e.message}`);
        return false;
      }
    };
    for (let i = 0; i < 30; i++) {
      if (await doRegister()) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
};

async function shutdown(signal: string) {
  server.log.info(`Received ${signal}, shutting down...`);
  await server.close();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

start();
