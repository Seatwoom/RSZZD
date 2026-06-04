import crypto from 'crypto';
import QRCode from 'qrcode';

const APP_NAME = 'ARGUS';
const DIGITS   = 6;
const STEP     = 30;
const WINDOW   = 1; // ±1 кроку (±30 секунд)

// Base32 decode (RFC 4648 — без padding requirement)
const B32_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(s: string): Buffer {
  const input = s.toUpperCase().replace(/=+$/, '');
  let bits = 0; let value = 0;
  const out: number[] = [];
  for (const c of input) {
    const idx = B32_CHARS.indexOf(c);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 0xff); }
  }
  return Buffer.from(out);
}

// Base32 encode
function base32Encode(buf: Buffer): string {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; out += B32_CHARS[(value >> bits) & 0x1f]; }
  }
  if (bits > 0) out += B32_CHARS[(value << (5 - bits)) & 0x1f];
  return out;
}

// HOTP (RFC 4226)
function hotp(key: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) |
               (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const TotpService = {
  generateSecret(): string {
    return base32Encode(crypto.randomBytes(20));
  },

  async generateQRDataUrl(email: string, secret: string): Promise<string> {
    const label  = encodeURIComponent(`${APP_NAME}:${email}`);
    const issuer = encodeURIComponent(APP_NAME);
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&digits=${DIGITS}&period=${STEP}`;
    return QRCode.toDataURL(uri);
  },

  verify(token: string, secret: string): boolean {
    if (!/^\d{6}$/.test(token)) return false;
    const key     = base32Decode(secret);
    const counter = Math.floor(Date.now() / 1000 / STEP);
    for (let delta = -WINDOW; delta <= WINDOW; delta++) {
      if (hotp(key, counter + delta) === token) return true;
    }
    return false;
  },
};
