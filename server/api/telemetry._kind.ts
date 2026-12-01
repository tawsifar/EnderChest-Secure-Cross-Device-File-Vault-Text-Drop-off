import { getCtx } from '@server/lib/context';
import { db } from '@server/lib/db';
import { track } from '@server/lib/events';
import { rateLimit } from '@server/lib/guard';
import { ApiError, api, ok, readJson, str } from '@server/lib/http';

type Ctx = { params: Promise<{ kind: string }> };

/** POST /api/telemetry/visit — page visit.  POST /api/telemetry/error — browser error report. */
export const POST = api<Ctx>(async (req, { params }) => {
  const { kind } = await params;
  const ctx = getCtx(req);
  const body = await readJson(req);

  if (kind === 'visit') {
    if (!ctx.visitorId || ctx.device.device === 'Bot') return ok();
    await rateLimit(`visit:${ctx.ipHash}`, 60);
    track(ctx, 'visit', { meta: { path: str(body.path, 'Path', { max: 200, optional: true }) ?? '/' } });
    return ok();
  }

  if (kind === 'error') {
    await rateLimit(`error:${ctx.ipHash}`, 20);
    await db()
      .from('app_errors')
      .insert({
        source: 'client',
        message: str(body.message, 'Message', { min: 1, max: 2000 }).slice(0, 500),
        stack: str(body.stack, 'Stack', { max: 8000, optional: true })?.slice(0, 4000) ?? null,
        url: str(body.url, 'URL', { max: 500, optional: true })?.slice(0, 300) ?? null,
        visitor_id: ctx.visitorId,
      });
    return ok();
  }

  throw new ApiError(404, 'Unknown telemetry kind.');
});
