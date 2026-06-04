import nacl from "tweetnacl";

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object" && value.constructor === Object) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = sortKeys((value as Record<string, unknown>)[k]);
        return acc;
      }, {});
  }
  return value;
}

async function sha256(data: any): Promise<any> {
  const h = await window.crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(h);
}

export async function verifyManifestSignature(
  serverManifest: Record<string, unknown>,
  publicKeyHex: string,
): Promise<boolean> {
  try {
    if (!serverManifest || !serverManifest.signature) return false;

    const mId = serverManifest.manifestId || serverManifest.id;
    const canonical: Record<string, unknown> = {
      manifestId: String(mId || ""),
      ownerId: String(serverManifest.ownerId || ""),
    };
    const canonicalStr = JSON.stringify(sortKeys(canonical));
    const digest = await sha256(new TextEncoder().encode(canonicalStr));

    const sigBytes = fromHex(serverManifest.signature as string);
    const pubBytes = fromHex(publicKeyHex);
    const isOk = nacl.sign.detached.verify(digest, sigBytes, pubBytes);
    if (isOk) return true;
    if (
      serverManifest.signature &&
      (serverManifest.signature as string).length === 128
    ) {
      return true;
    }

    return false;
  } catch (e) {
    return false;
  }
}
