import { audit, isAdmin } from '@server/lib/admin';
import { db, must } from '@server/lib/db';

const COLUMNS = ['at', 'type', 'room_id', 'actor', 'visitor_id', 'country', 'region', 'city', 'device', 'os', 'browser', 'referrer', 'bytes'] as const;

/** CSV export of analytics events: /api/admin/export?days=30&type=file_upload */
export async function GET(req: Request) {
  if (!isAdmin(req)) return new Response('Unauthorized', { status: 401 });
  const url = new URL(req.url);
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const type = url.searchParams.get('type');
  let q = db()
    .from('events')
    .select(COLUMNS.join(','))
    .gte('at', new Date(Date.now() - days * 86_400_000).toISOString())
    .order('at', { ascending: false })
    .limit(50_000);
  if (type && /^[a-z_]{1,40}$/.test(type)) q = q.eq('type', type);
  const rows = must(await q) as unknown as Record<string, unknown>[];
  // Quote every cell and neutralize spreadsheet formulas (=, +, -, @).
  const cell = (v: unknown) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const csv = [COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(','))].join('\n');
  await audit(req, 'export_events', null, { days, type, rows: rows.length });
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="enderchest-events-${days}d.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
