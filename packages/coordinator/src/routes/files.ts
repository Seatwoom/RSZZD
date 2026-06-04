import { FastifyInstance } from "fastify";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { JwtService } from "../services/jwt.js";
import { ClusterMap } from "../services/cluster-map.js";
import { AuditService } from "../services/audit.js";
import { ManifestSigner } from "../services/manifest-signer.js";

const prisma = new PrismaClient();

const MAX_USER_QUOTA_BYTES = BigInt(
  process.env.USER_QUOTA_BYTES
    ? process.env.USER_QUOTA_BYTES
    : 5 * 1024 * 1024 * 1024,
);

function canWrite(role: string): boolean {
  return role === "ADMIN" || role === "EDITOR";
}

const UploadInitSchema = z.object({
  manifestId: z.string().min(3),
  filename: z.string().min(1),
  mimeType: z.string().default("application/octet-stream"),
  totalSize: z.number().int().nonnegative(),
  chunkCount: z.number().int().positive(),
  chunkSize: z.number().int().positive(),
  encryptedDek: z.string().min(1),
  dekWrapAlgo: z.string().default("AES-GCM-256"),
  metadataEncrypted: z.boolean().default(false),
  chunks: z.array(
    z.object({
      chunkId: z.string().min(1),
      index: z.number().int().nonnegative(),
      size: z.number().int().positive(),
      iv: z.string().min(1),
      gcmTag: z.string().min(1),
      sha256: z.string().min(1),
    }),
  ),
});

export default async function filesRoutes(fastify: FastifyInstance) {
  fastify.addHook("onRequest", async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return reply.status(401).send({ error: { code: "UNAUTHORIZED" } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(" ")[1]);
    if (!payload) {
      return reply.status(401).send({ error: { code: "UNAUTHORIZED" } });
    }
    (request as any).user = payload;
  });

  fastify.post("/", async (request, reply) => {
    const { sub: userId, role } = (request as any).user;

    if (!canWrite(role)) {
      return reply.status(403).send({
        error: {
          code: "FORBIDDEN",
          message: "Роль VIEWER не має права на завантаження файлів",
        },
      });
    }

    const parsed = UploadInitSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "VALIDATION_ERROR", details: parsed.error.issues },
      });
    }
    const m = parsed.data;

    // Квота
    const used = await prisma.manifest.aggregate({
      _sum: { totalSize: true },
      where: { ownerId: userId, status: { not: "TOMBSTONED" } },
    });
    const currentUsage = BigInt(used._sum.totalSize ?? 0);
    if (currentUsage + BigInt(m.totalSize) > MAX_USER_QUOTA_BYTES) {
      return reply.status(402).send({ error: { code: "QUOTA_EXCEEDED" } });
    }

    // Ідемпотентність
    const existing = await prisma.manifest.findUnique({
      where: { id: m.manifestId },
      include: { chunks: true },
    });
    if (existing) {
      if (existing.ownerId !== userId) {
        return reply.status(409).send({ error: { code: "ID_COLLISION" } });
      }
      return reply.send({
        manifestId: existing.id,
        uploadPlan: existing.chunks.map((c) => ({
          chunkId: c.id,
          primary: c.primaryNodeId,
          replicas: safeParse(c.replicaNodeIds),
        })),
        resumed: true,
      });
    }

    // План розміщення
    const plan: { chunkId: string; primary: string; replicas: string[] }[] = [];
    const chunksToCreate: any[] = [];

    try {
      for (const c of m.chunks) {
        const p = await ClusterMap.getPlanForChunk(c.chunkId, 3);
        plan.push({
          chunkId: c.chunkId,
          primary: p.primary,
          replicas: p.replicas,
        });
        chunksToCreate.push({
          id: c.chunkId,
          index: c.index,
          size: c.size,
          iv: c.iv,
          gcmTag: c.gcmTag,
          sha256: c.sha256,
          primaryNodeId: p.primary,
          replicaNodeIds: JSON.stringify(p.replicas),
        });
      }
    } catch (e: any) {
      return reply
        .status(503)
        .send({ error: { code: "CLUSTER_UNAVAILABLE", message: e.message } });
    }

    const unsignedManifest = {
      manifestId: m.manifestId,
      version: 1,
      ownerId: userId,
      createdAt: new Date().toISOString(),
      filename: m.filename,
      mimeType: m.mimeType,
      totalSize: m.totalSize,
      chunkCount: m.chunkCount,
      chunkSize: m.chunkSize,
      encryptedDek: m.encryptedDek,
      dekWrapAlgo: m.dekWrapAlgo,
      metadataEncrypted: m.metadataEncrypted,
      chunks: m.chunks.map((c) => ({
        chunkId: c.chunkId,
        index: c.index,
        size: c.size,
        iv: c.iv,
        gcmTag: c.gcmTag,
        sha256: c.sha256,
        primaryNode: plan.find((p) => p.chunkId === c.chunkId)!.primary,
        replicaNodes: plan.find((p) => p.chunkId === c.chunkId)!.replicas,
      })),
      status: "UPLOADING",
    };
    const signature = ManifestSigner.sign(unsignedManifest);

    await prisma.manifest.create({
      data: {
        id: m.manifestId,
        version: 1,
        ownerId: userId,
        filename: m.filename,
        mimeType: m.mimeType,
        totalSize: BigInt(m.totalSize),
        chunkCount: m.chunkCount,
        chunkSize: m.chunkSize,
        encryptedDek: m.encryptedDek,
        dekWrapAlgo: m.dekWrapAlgo,
        metadataEncrypted: m.metadataEncrypted,
        signature,
        status: "UPLOADING",
        chunks: { create: chunksToCreate },
      },
    });

    await AuditService.log({
      userId,
      action: "upload_init",
      resource: m.manifestId,
      ipAddress: request.ip,
      userAgent: request.headers["user-agent"],
      success: true,
    });

    return reply.send({
      manifestId: m.manifestId,
      uploadPlan: plan,
      signature,
      resumed: false,
    });
  });

  // Крок 2: підтвердження завантаження — тільки власник
  fastify.post("/:manifestId/complete", async (request, reply) => {
    const { manifestId } = request.params as { manifestId: string };
    const { sub: userId, role } = (request as any).user;

    if (!canWrite(role)) {
      return reply.status(403).send({ error: { code: "FORBIDDEN" } });
    }

    const manifest = await prisma.manifest.findUnique({
      where: { id: manifestId },
    });
    if (!manifest)
      return reply.status(404).send({ error: { code: "NOT_FOUND" } });
    if (manifest.ownerId !== userId)
      return reply.status(403).send({ error: { code: "FORBIDDEN" } });

    await prisma.manifest.update({
      where: { id: manifestId },
      data: { status: "READY" },
    });
    await AuditService.log({
      userId,
      action: "upload_complete",
      resource: manifestId,
      ipAddress: request.ip,
      userAgent: request.headers["user-agent"],
      success: true,
    });
    return { ok: true };
  });

  fastify.get("/", async (request) => {
    const { sub: userId, role } = (request as any).user;

    if (role === "ADMIN") {
      const manifests = await prisma.manifest.findMany({
        where: { status: { not: "TOMBSTONED" } },
        orderBy: { createdAt: "desc" },
        include: { owner: { select: { email: true } } },
      });
      return manifests.map((m) => ({
        id: m.id,
        filename: m.filename,
        mimeType: m.mimeType,
        totalSize: Number(m.totalSize),
        chunkCount: m.chunkCount,
        status: m.status,
        createdAt: m.createdAt,
        ownerId: m.ownerId,
        ownerEmail: m.owner.email,
        accessLevel: "READ_WRITE",
      }));
    }

    const ownManifests = await prisma.manifest.findMany({
      where: { ownerId: userId, status: { not: "TOMBSTONED" } },
      orderBy: { createdAt: "desc" },
      include: { owner: { select: { email: true } } },
    });

    const sharedPerms = await prisma.filePermission.findMany({
      where: { userId, level: { not: "HIDDEN" } },
      include: {
        manifest: {
          include: { owner: { select: { email: true } } },
        },
      },
    });

    const ownIds = new Set(ownManifests.map((m) => m.id));
    const sharedManifests = sharedPerms
      .filter(
        (p) => !ownIds.has(p.manifestId) && p.manifest.status !== "TOMBSTONED",
      )
      .map((p) => ({
        id: p.manifest.id,
        filename: p.manifest.filename,
        mimeType: p.manifest.mimeType,
        totalSize: Number(p.manifest.totalSize),
        chunkCount: p.manifest.chunkCount,
        status: p.manifest.status,
        createdAt: p.manifest.createdAt,
        ownerId: p.manifest.ownerId,
        ownerEmail: p.manifest.owner.email,
        accessLevel: p.level,
      }));

    return [
      ...ownManifests.map((m) => ({
        id: m.id,
        filename: m.filename,
        mimeType: m.mimeType,
        totalSize: Number(m.totalSize),
        chunkCount: m.chunkCount,
        status: m.status,
        createdAt: m.createdAt,
        ownerId: m.ownerId,
        ownerEmail: m.owner.email,
        accessLevel: "READ_WRITE" as string,
      })),
      ...sharedManifests,
    ].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  });

  fastify.get("/:manifestId", async (request, reply) => {
    const { manifestId } = request.params as { manifestId: string };
    const { sub: userId, role } = (request as any).user;

    const manifest = await prisma.manifest.findUnique({
      where: { id: manifestId },
      include: { chunks: { orderBy: { index: "asc" } } },
    });
    if (!manifest || manifest.status === "TOMBSTONED") {
      return reply.status(404).send({ error: { code: "NOT_FOUND" } });
    }

    let accessLevel = "READ_WRITE";
    if (role !== "ADMIN" && manifest.ownerId !== userId) {
      const perm = await prisma.filePermission.findUnique({
        where: { manifestId_userId: { manifestId, userId } },
      });
      if (!perm || perm.level === "HIDDEN") {
        return reply.status(403).send({ error: { code: "FORBIDDEN" } });
      }
      accessLevel = perm.level;
    }

    const nodes = await ClusterMap.getAllNodes();
    const nodesById = new Map(
      nodes.map((n) => [n.id, `http://${n.hostname}:${n.port}`] as const),
    );

    const chunks = manifest.chunks.map((c) => {
      const replicas = safeParse(c.replicaNodeIds);
      return {
        chunkId: c.id,
        index: c.index,
        size: c.size,
        iv: c.iv,
        gcmTag: c.gcmTag,
        sha256: c.sha256,
        primaryNode: c.primaryNodeId,
        replicaNodes: replicas,
        urls: {
          primary: nodesById.get(c.primaryNodeId) || null,
          replicas: replicas
            .map((r) => nodesById.get(r) || null)
            .filter(Boolean),
        },
      };
    });

    await AuditService.log({
      userId,
      action: "download_manifest",
      resource: manifestId,
      ipAddress: request.ip,
      userAgent: request.headers["user-agent"],
      success: true,
    });

    return {
      manifestId: manifest.id,
      version: manifest.version,
      ownerId: manifest.ownerId,
      createdAt: manifest.createdAt,
      filename: manifest.filename,
      mimeType: manifest.mimeType,
      totalSize: Number(manifest.totalSize),
      chunkCount: manifest.chunkCount,
      chunkSize: manifest.chunkSize,
      encryptedDek: manifest.encryptedDek,
      dekWrapAlgo: manifest.dekWrapAlgo,
      metadataEncrypted: manifest.metadataEncrypted,
      status: manifest.status,
      signature: manifest.signature,
      accessLevel,
      chunks,
    };
  });

  fastify.delete("/:manifestId", async (request, reply) => {
    const { manifestId } = request.params as { manifestId: string };
    const { sub: userId, role } = (request as any).user;

    if (!canWrite(role)) {
      return reply.status(403).send({
        error: {
          code: "FORBIDDEN",
          message: "Роль VIEWER не може видаляти файли",
        },
      });
    }

    const manifest = await prisma.manifest.findUnique({
      where: { id: manifestId },
      include: { chunks: true },
    });

    if (!manifest)
      return reply.status(404).send({ error: { code: "NOT_FOUND" } });

    if (manifest.ownerId !== userId && role !== "ADMIN") {
      return reply.status(403).send({ error: { code: "FORBIDDEN" } });
    }

    try {
      await prisma.filePermission.deleteMany({
        where: { manifestId: manifestId },
      });

      await prisma.chunk.deleteMany({
        where: { manifestId: manifestId },
      });

      await prisma.manifest.delete({
        where: { id: manifestId },
      });
    } catch (dbError: any) {
      fastify.log.error("Помилка фізичного видалення з БД:", dbError);
      return reply
        .status(500)
        .send({ error: { code: "DATABASE_ERROR", message: dbError.message } });
    }
    const nodes = await ClusterMap.getAllNodes();
    const nodesById = new Map(nodes.map((n) => [n.id, n] as const));
    void Promise.all(
      manifest.chunks.flatMap((c) => {
        const targets = [c.primaryNodeId, ...safeParse(c.replicaNodeIds)];
        return targets.map(async (t) => {
          const n = nodesById.get(t);
          if (!n) return;
          try {
            await fetch(`http://${n.hostname}:${n.port}/chunks/${c.id}`, {
              method: "DELETE",
            });
          } catch {}
        });
      }),
    ).catch(() => undefined);

    await AuditService.log({
      userId,
      action: "file_delete",
      resource: manifestId,
      ipAddress: request.ip,
      userAgent: request.headers["user-agent"],
      success: true,
    });

    return {
      ok: true,
      message: "Файл повністю та фізично видалено з бази даних кластера.",
    };
  });
}

function safeParse(s: string): string[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
