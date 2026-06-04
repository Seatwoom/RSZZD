import { z } from 'zod';

export const ChunkSchema = z.object({
  chunkId: z.string(),
  index: z.number().int().min(0),
  size: z.number().int().min(1),
  iv: z.string(),
  gcmTag: z.string(),
  sha256: z.string(),
  primaryNode: z.string(),
  replicaNodes: z.array(z.string())
});

export const ManifestSchema = z.object({
  manifestId: z.string(),
  version: z.number().int().default(1),
  ownerId: z.string(),
  createdAt: z.string().datetime(),
  filename: z.string(),
  mimeType: z.string(),
  totalSize: z.number().int().min(0),
  chunkCount: z.number().int().min(1),
  chunkSize: z.number().int().min(1),
  encryptedDek: z.string(),
  dekWrapAlgo: z.string().default('AES-Key-Wrap-256'),
  metadataEncrypted: z.boolean().default(false),
  chunks: z.array(ChunkSchema),
  acl: z.object({
    ownerId: z.string(),
    sharedWith: z.array(z.object({
      userId: z.string(),
      permissions: z.array(z.enum(['read', 'write']))
    }))
  }),
  status: z.enum(['UPLOADING', 'READY', 'UNDER_REPLICATED', 'CORRUPTED', 'TOMBSTONED']),
  signature: z.string()
});

export type Manifest = z.infer<typeof ManifestSchema>;
export type Chunk = z.infer<typeof ChunkSchema>;
