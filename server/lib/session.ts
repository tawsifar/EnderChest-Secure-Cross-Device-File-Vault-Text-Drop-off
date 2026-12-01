import { after } from './after';
import { PUBLIC_SESSION_HOURS, SESSION_DAYS, type Role } from '@shared/constants';
import { hashToken, randomToken } from '@shared/secure';
import { db, must } from './db';
import { ApiError } from './http';
import { getCtx, type Ctx } from './context';

export interface RoomRow {
  id: string;
  password_hash: string | null;
  encrypted: boolean;
  kdf_salt: string | null;
  ttl_days: number;
  quota_bytes: number | null;
  frozen_at: string | null;
  created_at: string;
  last_active_at: string;
  expires_at: string;
}

export interface SessionRow {
  id: string;
  room_id: string;
  role: Role;
  label: string;
  device: string | null;
  country: string | null;
  public_mode: boolean;
  account_id: string | null;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface Auth {
  session: SessionRow;
  room: RoomRow;
  ctx: Ctx;
}

/** Tells the browser to drop its stored session (vs. ordinary 4xx errors like a burned file). */
const ENDED = { sessionEnded: true };

export const isExpired = (iso: string | null | undefined) => !!iso && new Date(iso).getTime() < Date.now();

/** Authenticates a device by its bearer token and checks its role. */
export async function auth(req: Request, allowed?: Role[]): Promise<Auth> {
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || token.length > 100) throw new ApiError(401, 'Please open the chest again.', ENDED);

  // must(): a database outage is a 500, not a reason to sign the device out.
  const data = must(
    await db().from('sessions').select('*, room:rooms(*)').eq('token_hash', hashToken(token)).maybeSingle(),
  );
  const row = data as (SessionRow & { room: RoomRow | null }) | null;

  if (!row || !row.room || row.revoked_at || isExpired(row.expires_at))
    throw new ApiError(401, 'Your session has ended. Please open the chest again.', ENDED);
  if (isExpired(row.room.expires_at)) throw new ApiError(410, 'This chest has expired and was emptied.', ENDED);
  if (row.room.frozen_at) throw new ApiError(423, 'This chest has been locked by the administrator.', ENDED);
  if (allowed && !allowed.includes(row.role)) throw new ApiError(403, "You don't have permission to do that in this chest.");

  const { room, ...session } = row;
  if (Date.now() - new Date(session.last_seen_at).getTime() > 60_000) {
    after(async () => {
      await db().from('sessions').update({ last_seen_at: new Date().toISOString() }).eq('id', session.id);
    });
  }
  return { session, room, ctx: getCtx(req) };
}

/** Pushes the room's expiry forward after any write. */
export function touchRoom(room: RoomRow) {
  after(async () => {
    const now = Date.now();
    await db()
      .from('rooms')
      .update({
        last_active_at: new Date(now).toISOString(),
        expires_at: new Date(now + room.ttl_days * 86_400_000).toISOString(),
      })
      .eq('id', room.id);
  });
}

export async function createSession(
  ctx: Ctx,
  room: RoomRow,
  role: Role,
  opts: { publicMode: boolean; label?: string; accountId?: string | null },
) {
  const token = randomToken();
  const ttl = opts.publicMode ? PUBLIC_SESSION_HOURS * 3_600_000 : SESSION_DAYS * 86_400_000;
  const session = must(
    await db()
      .from('sessions')
      .insert({
        room_id: room.id,
        token_hash: hashToken(token),
        role,
        label: (opts.label || ctx.device.label).slice(0, 40),
        device: ctx.device.label,
        country: ctx.country,
        visitor_id: ctx.visitorId,
        account_id: opts.accountId ?? null,
        public_mode: opts.publicMode,
        expires_at: new Date(Date.now() + ttl).toISOString(),
      })
      .select('id')
      .single(),
  ) as { id: string };

  return {
    sessionId: session.id,
    payload: {
      token,
      roomId: room.id,
      role,
      encrypted: room.encrypted,
      kdfSalt: room.kdf_salt,
      publicMode: opts.publicMode,
    },
  };
}
