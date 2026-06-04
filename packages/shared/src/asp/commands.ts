// Argus Sharding Protocol (ASP) Types

export type ASPCommand =
  | { op: 'WRITE'; chunkId: string; payload: Uint8Array; primary: boolean }
  | { op: 'READ'; chunkId: string }
  | { op: 'DELETE'; chunkId: string }
  | { op: 'REPLICATE'; chunkId: string; fromNode: string; toNodes: string[] }
  | { op: 'VERIFY'; chunkId: string; expectedSha: string }
  | { op: 'STATS' }
  | { op: 'PING' };

export type ASPResponse =
  | { ok: true; op: string; requestId: string; data?: any }
  | { ok: false; op: string; requestId: string; error: string };

export type ASPEvent = 
  | { type: 'CHUNK_RECEIVED'; payload: { chunkId: string } }
  | { type: 'CHUNK_DELETED'; payload: { chunkId: string } }
  | { type: 'INTEGRITY_FAIL'; payload: { chunkId: string, expectedSha: string, actualSha: string } };
