import crypto from 'crypto';

export class ConsistentHashRing {
  private ring: Map<string, string> = new Map();
  private sortedHashes: string[] = [];

  addNode(nodeId: string, vnodeCount = 256): string[] {
    const tokens: string[] = [];
    for (let i = 0; i < vnodeCount; i++) {
      const hash = crypto.createHash('sha256').update(`${nodeId}:vnode-${i}`).digest('hex');
      this.ring.set(hash, nodeId);
      tokens.push(hash);
    }
    this.sortedHashes = [...this.ring.keys()].sort();
    return tokens;
  }

  removeNode(nodeId: string): void {
    const hashesToRemove = [...this.ring.entries()]
      .filter(([_, id]) => id === nodeId)
      .map(([hash]) => hash);
      
    hashesToRemove.forEach(h => this.ring.delete(h));
    this.sortedHashes = [...this.ring.keys()].sort();
  }

  private binarySearchGreaterOrEqual(arr: string[], target: string): number {
    let left = 0;
    let right = arr.length - 1;
    let result = arr.length; // Default to wrap-around

    while (left <= right) {
      const mid = Math.floor((left + right) / 2);
      if (arr[mid] >= target) {
        result = mid;
        right = mid - 1;
      } else {
        left = mid + 1;
      }
    }
    return result;
  }

  getNode(chunkId: string): string | null {
    if (this.sortedHashes.length === 0) return null;
    const h = crypto.createHash('sha256').update(chunkId).digest('hex');
    const idx = this.binarySearchGreaterOrEqual(this.sortedHashes, h);
    const wrapped = idx === this.sortedHashes.length ? 0 : idx;
    return this.ring.get(this.sortedHashes[wrapped]) || null;
  }

  getNReplicas(chunkId: string, n: number): string[] {
    if (this.sortedHashes.length === 0) return [];
    const uniqueNodes = new Set(this.ring.values());
    const target = Math.min(n, uniqueNodes.size);
    const result = new Set<string>();

    const h = crypto.createHash('sha256').update(chunkId).digest('hex');
    let idx = this.binarySearchGreaterOrEqual(this.sortedHashes, h);
    if (idx === this.sortedHashes.length) idx = 0;

    // Обхід кільця за годинниковою стрілкою від позиції ключа
    for (let i = 0; i < this.sortedHashes.length && result.size < target; i++) {
      const pos = (idx + i) % this.sortedHashes.length;
      const node = this.ring.get(this.sortedHashes[pos])!;
      result.add(node);
    }

    return [...result];
  }
}
