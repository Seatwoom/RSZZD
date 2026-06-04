// WebCrypto AES-GCM двигун. Всі Uint8Array мають тип <ArrayBuffer>
// бо SharedArrayBuffer до WebCrypto не передається.

export async function generateDEK(): Promise<CryptoKey> {
  return window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exportDEK(dek: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const exported = await window.crypto.subtle.exportKey('raw', dek);
  return new Uint8Array(exported);
}

export async function importDEK(rawKey: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return window.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM' },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function deriveIV(dek: CryptoKey, chunkIndex: number): Promise<Uint8Array<ArrayBuffer>> {
  const exportedDek = await exportDEK(dek);

  const hkdfKey = await window.crypto.subtle.importKey(
    'raw',
    exportedDek,
    { name: 'HKDF' },
    false,
    ['deriveBits'],
  );

  const enc = new TextEncoder();
  const info = new Uint8Array([...enc.encode('iv'), ...new Uint8Array(new Uint32Array([chunkIndex]).buffer)]);

  const ivBits = await window.crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    hkdfKey,
    96,
  );

  return new Uint8Array(ivBits);
}

export async function encryptChunk(
  dek: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  chunkData: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
): Promise<{ ciphertext: Uint8Array<ArrayBuffer>; tag: Uint8Array<ArrayBuffer> }> {
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    dek,
    chunkData,
  );

  const encryptedBytes = new Uint8Array(encryptedBuf);
  const ciphertext = new Uint8Array(encryptedBytes.buffer.slice(0, encryptedBytes.length - 16));
  const tag = new Uint8Array(encryptedBytes.buffer.slice(encryptedBytes.length - 16));

  return { ciphertext, tag };
}

export async function decryptChunk(
  dek: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  encryptedChunkWithTag: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const decryptedBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    dek,
    encryptedChunkWithTag,
  );
  return new Uint8Array(decryptedBuf);
}

export async function wrapDEK(dek: CryptoKey, mekBytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const kek = await window.crypto.subtle.importKey(
    'raw',
    mekBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );

  const rawDek = await exportDEK(dek);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const wrapped = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    kek,
    rawDek,
  );

  const combined = new Uint8Array(iv.length + wrapped.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(wrapped), iv.length);

  return btoa(String.fromCharCode(...combined));
}

export async function unwrapDEK(wrappedB64: string, mekBytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const bytes = Uint8Array.from(atob(wrappedB64), c => c.charCodeAt(0));
  const iv = new Uint8Array(bytes.buffer.slice(0, 12));
  const wrapped = new Uint8Array(bytes.buffer.slice(12));

  const kek = await window.crypto.subtle.importKey(
    'raw',
    mekBytes,
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );

  const rawDekBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    kek,
    wrapped,
  );

  return importDEK(new Uint8Array(rawDekBuf));
}

export async function hashSHA256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
