import { safeEqual } from '@shared/secure';
import { runCleanup } from '@server/lib/cleanup';
import { ApiError, api, ok } from '@server/lib/http';

export const maxDuration = 300;

/** Daily Vercel Cron job. Vercel sends "Authorization: Bearer $CRON_SECRET". */
export const GET = api(async (req) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get('authorization') || '', `Bearer ${secret}`)) throw new ApiError(401, 'Unauthorized.');
  return ok(await runCleanup());
});
