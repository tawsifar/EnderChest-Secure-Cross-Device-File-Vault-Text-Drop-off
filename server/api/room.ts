import { CAN } from '@shared/constants';
import { hashPassword } from '@shared/secure';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { api, int, ok, readJson, str } from '@server/lib/http';
import { broadcast } from '@server/lib/realtime';
import { destroyRoom, roomStatus } from '@server/lib/room';
import { auth } from '@server/lib/session';
import { getSettings } from '@server/lib/settings';

export const GET = api(async (req) => ok(await roomStatus(await auth(req))));

/** Owner settings: expiry and password. */
export const PATCH = api(async (req) => {
  const a = await auth(req, CAN.manage);
  const body = await readJson(req);
  const update: Record<string, unknown> = {};

  if (body.ttlDays !== undefined) {
    const { max_room_ttl_days } = await getSettings();
    update.ttl_days = int(body.ttlDays, 'Expiry', 1, max_room_ttl_days);
    update.expires_at = new Date(Date.now() + (update.ttl_days as number) * 86_400_000).toISOString();
  }
  if (body.password === null) update.password_hash = null;
  else if (body.password !== undefined) update.password_hash = hashPassword(str(body.password, 'Password', { min: 4, max: 100 }));

  if (Object.keys(update).length) {
    must(await db().from('rooms').update(update).eq('id', a.room.id));
    track(a.ctx, 'room_update', { roomId: a.room.id, sessionId: a.session.id, meta: { fields: Object.keys(update) } });
    broadcast(a.room.id, 'room');
  }
  return ok();
});

export const DELETE = api(async (req) => {
  const a = await auth(req, CAN.manage);
  await destroyRoom(a.room.id);
  track(a.ctx, 'room_delete', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
  broadcast(a.room.id, 'deleted');
  return ok();
});
