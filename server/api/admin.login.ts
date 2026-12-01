import { safeEqual } from '@shared/secure';
import { audit, newAdminCookie } from '@server/lib/admin';
import { getCtx } from '@server/lib/context';
import { rateLimit } from '@server/lib/guard';
import { ApiError, api, readJson, str } from '@server/lib/http';

export const POST = api(async (req) => {
  const ctx = getCtx(req);
  await rateLimit(`admin-login:${ctx.ipHash}`, 5, 900);
  const expected = process.env.ADMIN_PASSWORD?.trim();
  if (!expected || expected.length < 12) throw new ApiError(503, 'ADMIN_PASSWORD is not configured (12+ characters required).');
  const password = str((await readJson(req)).password, 'Password', { min: 1, max: 200 });
  if (!safeEqual(password, expected)) {
    await audit(req, 'login_failed');
    throw new ApiError(401, 'Wrong password.');
  }
  await audit(req, 'login');
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': newAdminCookie(), 'Cache-Control': 'no-store' } });
});
