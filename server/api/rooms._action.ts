import { LIMITS, type Role } from '@shared/constants';
import { hashCode, hashPassword, hashToken, hmac, verifyPassword } from '@shared/secure';
import { getCtx } from '@server/lib/context';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { assertNotBlocked, rateLimit } from '@server/lib/guard';
import { ApiError, api, int, ok, readJson, str } from '@server/lib/http';
import { createSession, isExpired, touchRoom, type RoomRow } from '@server/lib/session';
import { getSettings } from '@server/lib/settings';

type Ctx = { params: Promise<{ action: string }> };

export const POST = api<Ctx>(async (req, { params }) => {
  const { action } = await params;
  const ctx = getCtx(req);
  const body = await readJson(req);
  const publicMode = body.publicMode === true;
  const label = str(body.label, 'Device name', { max: LIMITS.labelMax, optional: true });
  await assertNotBlocked(ctx);

  if (action === 'create') {
    await rateLimit(`create:${ctx.ipHash}`, 10);
    const code = str(body.code, 'Code', { min: LIMITS.codeMin, max: LIMITS.codeMax });
    const password = str(body.password, 'Password', { min: 4, max: 100, optional: true });
    const encrypted = body.encrypted === true;
    const kdfSalt = encrypted ? str(body.kdfSalt, 'Encryption salt', { min: 16, max: 64 }) : null;
    const settings = await getSettings();
    const ttlDays = int(body.ttlDays, 'Expiry', 1, settings.max_room_ttl_days, settings.default_room_ttl_days);

    const res = await db()
      .from('rooms')
      .insert({
        code_hash: hashCode(code),
        password_hash: password ? hashPassword(password) : null,
        encrypted,
        kdf_salt: kdfSalt,
        ttl_days: ttlDays,
        expires_at: new Date(Date.now() + ttlDays * 86_400_000).toISOString(),
        created_visitor: ctx.visitorId,
      })
      .select('*')
      .single();
    if (res.error?.code === '23505') throw new ApiError(409, 'That code is already taken. Pick another one.');
    const room = must(res) as RoomRow;
    const { sessionId, payload } = await createSession(ctx, room, 'owner', { publicMode, label });
    track(ctx, 'room_create', { roomId: room.id, sessionId, actor: label ?? ctx.device.label, meta: { encrypted, password: !!password, ttlDays } });
    return ok(payload, 201);
  }

  if (action === 'open') {
    await rateLimit(`open:${ctx.ipHash}`, 10);
    const code = str(body.code, 'Code', { min: 1, max: LIMITS.codeMax });
    const password = str(body.password, 'Password', { max: 100, optional: true });
    const room = must(await db().from('rooms').select('*').eq('code_hash', hashCode(code)).maybeSingle()) as RoomRow | null;

    if (!room || isExpired(room.expires_at)) {
      track(ctx, 'room_open_failed', { meta: { reason: 'not_found' } });
      throw new ApiError(404, 'No chest found with that code.');
    }
    if (room.frozen_at) throw new ApiError(423, 'This chest has been locked by the administrator.');
    if (room.password_hash) {
      if (!password) throw new ApiError(401, 'This chest is protected by a password.', { needsPassword: true });
      if (!verifyPassword(password, room.password_hash)) {
        track(ctx, 'room_open_failed', { roomId: room.id, meta: { reason: 'password' } });
        throw new ApiError(401, 'Wrong password.', { needsPassword: true });
      }
    }
    const { sessionId, payload } = await createSession(ctx, room, 'owner', { publicMode, label });
    track(ctx, 'room_open', { roomId: room.id, sessionId, actor: label ?? ctx.device.label });
    touchRoom(room);
    return ok(payload);
  }

  if (action === 'redeem') {
    const secret = str(body.secret, 'Code', { min: 6, max: 100 }).trim();
    const isPin = /^\d{6}$/.test(secret);
    await rateLimit(`redeem:${ctx.ipHash}`, isPin ? 5 : 20);
    if (isPin) await rateLimit('pin:global', 300); // caps distributed PIN guessing

    const data = must(
      await db()
        .from('room_links')
        .select('*, room:rooms(*)')
        .eq('token_hash', isPin ? hmac(`pin:${secret}`) : hashToken(secret))
        .maybeSingle(),
    );
    const link = data as
      | { id: string; kind: string; role: Role; uses: number; max_uses: number | null; expires_at: string | null; revoked_at: string | null; room: RoomRow | null }
      | null;
    const room = link?.room;
    const dead =
      !link || !room || link.revoked_at || isExpired(link.expires_at) || (link.max_uses !== null && link.uses >= link.max_uses);
    if (dead || isExpired(room!.expires_at)) {
      track(ctx, 'room_open_failed', { meta: { reason: isPin ? 'pin' : 'link' } });
      throw new ApiError(404, isPin ? 'That PIN is wrong or has expired.' : 'This link is invalid or has expired.');
    }
    if (room!.frozen_at) throw new ApiError(423, 'This chest has been locked by the administrator.');

    // Optimistic increment so a single-use link can't be redeemed twice concurrently.
    const claimed = must(
      await db().from('room_links').update({ uses: link!.uses + 1 }).eq('id', link!.id).eq('uses', link!.uses).select('id'),
    ) as unknown[];
    if (!claimed.length) throw new ApiError(409, 'This link was just used. Please try again.');

    const { sessionId, payload } = await createSession(ctx, room!, link!.role, { publicMode, label });
    track(ctx, 'room_join', { roomId: room!.id, sessionId, actor: label ?? ctx.device.label, meta: { via: link!.kind, role: link!.role } });
    touchRoom(room!);
    return ok(payload);
  }

  throw new ApiError(404, 'Unknown action.');
});
