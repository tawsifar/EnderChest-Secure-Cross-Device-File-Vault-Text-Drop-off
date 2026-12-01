import { adminCookie } from '@server/lib/admin';

export async function POST() {
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': adminCookie(null), 'Cache-Control': 'no-store' } });
}
