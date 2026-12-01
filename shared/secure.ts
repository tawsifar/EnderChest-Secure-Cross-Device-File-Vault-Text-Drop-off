// Server-only crypto helpers. Imports only node:crypto (testable with node --test).
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { normalizeCode } from './codes.ts';

function secret() {
  // SESSION_SECRET is the name v1 used; either works.
  const s = (process.env.APP_SECRET || process.env.SESSION_SECRET)?.trim();
  if (!s || s.length < 16) throw new Error('APP_SECRET must be set (16+ characters)');
  return s;
}

export const hmac = (value: string) => createHmac('sha256', secret()).update(value).digest('hex');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Room codes are peppered so a leaked database can't be brute-forced offline. */
export const hashCode = (code: string) => hmac(`code:${normalizeCode(code)}`);
/** Session/link tokens are high-entropy random values, so a plain hash is enough. */
export const hashToken = (token: string) => sha256(token);
export const hashIp = (ip: string) => hmac(`ip:${ip}`).slice(0, 32);

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const test = scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, SCRYPT);
  return safeEqual(test.toString('base64url'), hash);
}

/** Admin cookie value: "<expiryMs>.<hmac>". */
export function signAdmin(ttlMs: number, now = Date.now()) {
  const exp = String(now + ttlMs);
  return `${exp}.${hmac(`admin:${exp}`)}`;
}

export function verifyAdmin(value: string | undefined, now = Date.now()) {
  if (!value) return false;
  const [exp, sig] = value.split('.');
  if (!exp || !sig || Number(exp) < now) return false;
  return safeEqual(sig, hmac(`admin:${exp}`));
}
