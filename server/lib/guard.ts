import { db } from './db';
import { ApiError } from './http';
import type { Ctx } from './context';

/** Postgres-backed rate limit, shared across all serverless instances. Fails open on DB errors. */
export async function rateLimit(key: string, max: number, windowSeconds = 60) {
  const { data, error } = await db().rpc('hit_rate_limit', {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max: max,
  });
  if (error) return console.error('rate limit check failed', error.message);
  if (data === false) throw new ApiError(429, 'Too many attempts. Please wait a minute and try again.');
}

export async function assertNotBlocked(ctx: Ctx) {
  const filters = [`and(kind.eq.ip,value.eq.${ctx.ipHash})`];
  if (ctx.visitorId) filters.push(`and(kind.eq.visitor,value.eq.${ctx.visitorId})`);
  const { data } = await db().from('blocks').select('id').or(filters.join(',')).limit(1);
  if (data?.length) throw new ApiError(403, 'Access from this device has been blocked.');
}
