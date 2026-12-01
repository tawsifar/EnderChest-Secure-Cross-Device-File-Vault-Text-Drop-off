import { CAN, snippetBodyMax, storedTextMax } from '@shared/constants';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { rateLimit } from '@server/lib/guard';
import { ApiError, api, int, isUuid, ok, readJson, str } from '@server/lib/http';
import { broadcast } from '@server/lib/realtime';
import { auth, touchRoom } from '@server/lib/session';

type Ctx = { params: Promise<{ id: string; action?: string[] }> };
const KEEP_VERSIONS = 20;

function checkId(id: string) {
  if (!isUuid(id)) throw new ApiError(400, 'Invalid note.');
}

/** Version history of a note. */
export const GET = api<Ctx>(async (req, { params }) => {
  const { id } = await params;
  checkId(id);
  const a = await auth(req, CAN.read);
  const owned = must(await db().from('snippets').select('id').eq('id', id).eq('room_id', a.room.id)) as unknown[];
  if (!owned.length) throw new ApiError(404, 'Note not found.');
  const versions = must(
    await db()
      .from('snippet_versions')
      .select('version, title, body, author_label, created_at')
      .eq('snippet_id', id)
      .order('version', { ascending: false })
      .limit(KEEP_VERSIONS),
  );
  return ok({ versions });
});

/** Saves a note with optimistic concurrency: a stale baseVersion returns 409 with the current copy. */
export const PATCH = api<Ctx>(async (req, { params }) => {
  const { id } = await params;
  checkId(id);
  const a = await auth(req, CAN.edit);
  await rateLimit(`snippet:${a.session.id}`, 120);
  const b = await readJson(req);
  const base = int(b.baseVersion, 'Version', 1, 1_000_000);
  const title = str(b.title, 'Title', { max: storedTextMax(200, a.room.encrypted), optional: true }) ?? '';
  const body = str(b.body, 'Text', { max: snippetBodyMax(a.room.encrypted), optional: true }) ?? '';

  const updated = must(
    await db()
      .from('snippets')
      .update({ title, body, version: base + 1, author_label: a.session.label, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('room_id', a.room.id)
      .eq('version', base)
      .eq('burn', false)
      .select('id'),
  ) as unknown[];

  if (!updated.length) {
    const { data: current } = await db()
      .from('snippets')
      .select('id, title, body, version, author_label, updated_at')
      .eq('id', id)
      .eq('room_id', a.room.id)
      .maybeSingle();
    if (!current) throw new ApiError(404, 'This note was deleted.');
    throw new ApiError(409, 'This note was changed on another device.', { current });
  }

  await db().from('snippet_versions').insert({ snippet_id: id, version: base + 1, title, body, author_label: a.session.label });
  await db().from('snippet_versions').delete().eq('snippet_id', id).lte('version', base + 1 - KEEP_VERSIONS);
  track(a.ctx, 'snippet_save', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
  broadcast(a.room.id, 'snippets');
  touchRoom(a.room);
  return ok({ version: base + 1 });
});

export const DELETE = api<Ctx>(async (req, { params }) => {
  const { id } = await params;
  checkId(id);
  const a = await auth(req, CAN.edit);
  must(await db().from('snippets').delete().eq('id', id).eq('room_id', a.room.id));
  track(a.ctx, 'snippet_delete', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
  broadcast(a.room.id, 'snippets');
  return ok();
});

/** Reveals a burn-after-reading note exactly once, then deletes it. */
export const POST = api<Ctx>(async (req, { params }) => {
  const { id, action } = await params;
  checkId(id);
  if (action?.[0] !== 'reveal') throw new ApiError(404, 'Unknown action.');
  const a = await auth(req, CAN.read);
  const rows = must(
    await db().from('snippets').delete().eq('id', id).eq('room_id', a.room.id).eq('burn', true).select('title, body'),
  ) as { title: string; body: string }[];
  if (!rows.length) throw new ApiError(410, 'This secret note was already read.');
  track(a.ctx, 'snippet_reveal', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
  broadcast(a.room.id, 'snippets');
  return ok(rows[0]);
});
