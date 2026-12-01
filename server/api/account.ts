import { CAN } from '@shared/constants';
import { getCtx } from '@server/lib/context';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { assertNotBlocked, rateLimit } from '@server/lib/guard';
import { ApiError, api, isUuid, ok, readJson, str } from '@server/lib/http';
import { auth, createSession, isExpired, touchRoom, type RoomRow } from '@server/lib/session';

/** Verifies the Supabase Auth access token sent by a signed-in browser. */
async function account(req: Request) {
  const token = req.headers.get('x-account-token');
  if (!token) throw new ApiError(401, 'Please sign in first.');
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) throw new ApiError(401, 'Your sign-in has expired. Please sign in again.');
  return data.user;
}

/** Lists the chests saved to the signed-in account. */
export const GET = api(async (req) => {
  const user = await account(req);
  const rows = must(
    await db()
      .from('account_rooms')
      .select('room_id, label, created_at, room:rooms(encrypted, expires_at, frozen_at)')
      .eq('account_id', user.id)
      .order('created_at', { ascending: false }),
  ) as unknown as { room_id: string; label: string; created_at: string; room: { encrypted: boolean; expires_at: string; frozen_at: string | null } | null }[];
  return ok({
    email: user.email,
    rooms: rows
      .filter((r) => r.room && !isExpired(r.room.expires_at))
      .map((r) => ({ roomId: r.room_id, label: r.label, savedAt: r.created_at, encrypted: r.room!.encrypted, expiresAt: r.room!.expires_at })),
  });
});

/**
 * POST { op: 'save', label }  with the room session in Authorization: saves the current chest.
 * POST { op: 'enter', roomId, publicMode }: opens a saved chest on this device.
 */
export const POST = api(async (req) => {
  const user = await account(req);
  const body = await readJson(req);

  if (body.op === 'save') {
    const a = await auth(req, CAN.manage);
    const label = str(body.label, 'Name', { max: 60, optional: true }) ?? '';
    must(
      await db().from('account_rooms').upsert({ account_id: user.id, room_id: a.room.id, label }, { onConflict: 'account_id,room_id' }),
    );
    track(a.ctx, 'account_save', { roomId: a.room.id, sessionId: a.session.id });
    return ok();
  }

  if (body.op === 'enter') {
    const ctx = getCtx(req);
    await assertNotBlocked(ctx);
    await rateLimit(`account-enter:${user.id}`, 30);
    if (!isUuid(body.roomId)) throw new ApiError(400, 'Invalid chest.');
    const saved = must(
      await db().from('account_rooms').select('room:rooms(*)').eq('account_id', user.id).eq('room_id', body.roomId).maybeSingle(),
    ) as unknown as { room: RoomRow | null } | null;
    const room = saved?.room;
    if (!room || isExpired(room.expires_at)) throw new ApiError(404, 'This chest no longer exists.');
    if (room.frozen_at) throw new ApiError(423, 'This chest has been locked by the administrator.');
    const { sessionId, payload } = await createSession(ctx, room, 'owner', {
      publicMode: body.publicMode === true,
      accountId: user.id,
    });
    track(ctx, 'room_open', { roomId: room.id, sessionId, meta: { via: 'account' } });
    touchRoom(room);
    return ok(payload);
  }

  throw new ApiError(400, 'Unknown operation.');
});

export const DELETE = api(async (req) => {
  const user = await account(req);
  const roomId = new URL(req.url).searchParams.get('roomId');
  if (!isUuid(roomId)) throw new ApiError(400, 'Invalid chest.');
  must(await db().from('account_rooms').delete().eq('account_id', user.id).eq('room_id', roomId));
  return ok();
});
