// argon2-bundled.min.js має WASM вбудований як base64 — не робить fetch до зовнішніх файлів
import argon2 from 'argon2-browser/dist/argon2-bundled.min.js';

const enc = new TextEncoder();

export async function generateMEK(
  password: string,
  saltHex: string,
  params: { t: number; m: number; p: number },
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = Uint8Array.from(saltHex.match(/.{1,2}/g)!.map(b => parseInt(b, 16)));

  const result = await argon2.hash({
    pass: password,
    salt,
    time: params.t,
    mem: params.m,
    hashLen: 32,
    parallelism: params.p,
    type: argon2.ArgonType.Argon2id,
  });

  // argon2-browser може повертати SharedArrayBuffer — копіюємо у чистий ArrayBuffer
  const copy = new ArrayBuffer(result.hash.byteLength);
  new Uint8Array(copy).set(result.hash);
  return new Uint8Array(copy);
}

export async function generateAuthProof(mek: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await window.crypto.subtle.importKey(
    'raw',
    mek,
    { name: 'HKDF' },
    false,
    ['deriveBits'],
  );

  const proofBits = await window.crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('auth-token') },
    key,
    256,
  );

  return Array.from(new Uint8Array(proofBits)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function generateRandomSalt(): string {
  const buf = window.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join('');
}
