import { CAN, snippetBodyMax, storedTextMax } from '@shared/constants';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { rateLimit } from '@server/lib/guard';
import { api, ok, readJson, str } from '@server/lib/http';
import { broadcast } from '@server/lib/realtime';
import { auth, touchRoom } from '@server/lib/session';

export const POST = api(async (req) => {
  const a = await auth(req, CAN.edit);
  await rateLimit(`snippet:${a.session.id}`, 60);
  const b = await readJson(req);
  const title = str(b.title, 'Title', { max: storedTextMax(200, a.room.encrypted), optional: true }) ?? '';
  const body = str(b.body, 'Text', { max: snippetBodyMax(a.room.encrypted), optional: true }) ?? '';
  const snippet = must(
    await db()
      .from('snippets')
      .insert({ room_id: a.room.id, title, body, burn: b.burn === true, created_by: a.session.id, author_label: a.session.label })
      .select('id, version')
      .single(),
  ) as { id: string; version: number };
  if (b.burn !== true)
    await db().from('snippet_versions').insert({ snippet_id: snippet.id, version: 1, title, body, author_label: a.session.label });
  track(a.ctx, 'snippet_save', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label, meta: { burn: b.burn === true } });
  broadcast(a.room.id, 'snippets');
  touchRoom(a.room);
  return ok(snippet, 201);
});
