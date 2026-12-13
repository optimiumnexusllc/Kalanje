import crypto from 'node:crypto';

/** TOTP (RFC 6238), compatible Google Authenticator, Microsoft Authenticator, Aegis… */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string) {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Base32 invalide');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export function totp(secret: string, time = Date.now(), step = 30, digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / step)));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).toString();
  return code.padStart(digits, '0');
}

/**
 * Intervalle (compteur RFC 6238) auquel correspond le code, avec une dérive d'horloge de ±1 intervalle (30 s) ;
 * null si le code est faux. Sert à refuser le rejeu d'un code déjà utilisé.
 */
export function totpStep(secret: string, code: string, time = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const base = Math.floor(time / 1000 / 30);
  let hit: number | null = null;
  for (const w of [-1, 0, 1]) if (crypto.timingSafeEqual(Buffer.from(totp(secret, time + w * 30_000)), Buffer.from(code))) hit = base + w;
  return hit;
}

/** Accepte une dérive d'horloge de ±1 intervalle (30 s). */
export const verifyTotp = (secret: string, code: string, time = Date.now()) => totpStep(secret, code, time) !== null;

export const otpauthUrl = (secret: string, account: string, issuer = 'Kalanje') =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
