import { db } from '@server/lib/db';

/** Uptime/config check. Reports only yes/no flags, never values. */
export async function GET() {
  let database = false;
  try {
    const { error } = await db().from('settings').select('key').limit(1);
    database = !error;
  } catch {}
  const config = {
    appSecret: (process.env.APP_SECRET?.length ?? 0) >= 16,
    adminPassword: (process.env.ADMIN_PASSWORD?.length ?? 0) >= 12,
    cronSecret: !!process.env.CRON_SECRET,
    push: !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && !!process.env.VAPID_PRIVATE_KEY,
  };
  const ok = database && config.appSecret;
  return Response.json({ ok, database, ...config }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
