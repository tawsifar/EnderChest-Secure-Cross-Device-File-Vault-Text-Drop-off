import { signAdmin, verifyAdmin } from '@shared/secure';
import { getCtx } from './context';
import { db } from './db';
import { ApiError } from './http';

export const ADMIN_COOKIE = 'ec_admin';
export const ADMIN_TTL_MS = 12 * 3_600_000;

export function readCookie(req: Request, name: string) {
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export const isAdmin = (req: Request) => verifyAdmin(readCookie(req, ADMIN_COOKIE));

/**
 * Guards every admin endpoint. Writes must also come from this site: the cookie is SameSite=Strict
 * and the Origin header has to match, which blocks cross-site request forgery.
 */
export function requireAdmin(req: Request) {
  if (!isAdmin(req)) throw new ApiError(401, 'Please sign in to the admin panel.');
  if (req.method !== 'GET') {
    const origin = req.headers.get('origin');
    if (!origin || new URL(origin).host !== new URL(req.url).host) throw new ApiError(403, 'Cross-site request blocked.');
  }
}

export function adminCookie(value: string | null) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return value === null
    ? `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
    : `${ADMIN_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ADMIN_TTL_MS / 1000}${secure}`;
}

export const newAdminCookie = () => adminCookie(signAdmin(ADMIN_TTL_MS));

export async function audit(req: Request, action: string, target?: string | null, meta?: Record<string, unknown>) {
  const { error } = await db()
    .from('admin_audit')
    .insert({ action, target: target ?? null, meta: meta ?? null, ip_hash: getCtx(req).ipHash });
  if (error) console.error('audit failed', error.message);
}
