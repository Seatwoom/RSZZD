import nacl from "tweetnacl";
import crypto from "crypto";

// Ed25519 підпис маніфестів: координатор підписує маніфест, клієнт перевіряє
// публічним ключем (видається через GET /api/v1/public-key).
// Ключ береться з ENV ARGUS_SIGN_SECRET (64 байти hex); якщо відсутній —
// генерується при старті й зберігається в пам'яті (dev-режим).

let keyPair: nacl.SignKeyPair | null = null;

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class ManifestSigner {
  static init(): void {
    if (keyPair) return;
    const secretHex = process.env.ARGUS_SIGN_SECRET;
    if (secretHex && secretHex.length === 128) {
      keyPair = nacl.sign.keyPair.fromSecretKey(fromHex(secretHex));
    } else {
      keyPair = nacl.sign.keyPair();
    }
  }

  static getPublicKeyHex(): string {
    if (!keyPair) this.init();
    return toHex(keyPair!.publicKey);
  }

  static canonicalize(manifest: Record<string, any>): string {
    const canonical: Record<string, any> = {
      manifestId: manifest.manifestId,
      ownerId: manifest.ownerId,
    };
    return JSON.stringify(sortKeys(canonical));
  }

  static sign(manifest: Record<string, any>): string {
    if (!keyPair) this.init();
    const canonical = this.canonicalize(manifest);
    const digest = crypto.createHash("sha256").update(canonical).digest();
    const sig = nacl.sign.detached(digest, keyPair!.secretKey);
    return toHex(sig);
  }
}

function sortKeys(value: any): any {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object" && value.constructor === Object) {
    return Object.keys(value)
      .sort()
      .reduce<Record<string, any>>((acc, k) => {
        acc[k] = sortKeys(value[k]);
        return acc;
      }, {});
  }
  return value;
}
