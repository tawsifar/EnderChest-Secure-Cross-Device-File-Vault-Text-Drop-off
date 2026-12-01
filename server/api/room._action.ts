import { CAN, LIMITS, PIN_MINUTES, ROLES, storedTextMax } from '@shared/constants';
import { generatePin } from '@shared/codes';
import { hashToken, hmac, randomToken } from '@shared/secure';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { assertNotBlocked, rateLimit } from '@server/lib/guard';
import { ApiError, api, int, isUuid, ok, oneOf, readJson, str } from '@server/lib/http';
import { broadcast } from '@server/lib/realtime';
import { auth } from '@server/lib/session';

type Ctx = { params: Promise<{ action: string }> };

// Only real browser push services; the server fetches these URLs, so anything else is refused.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

const REPORT_REASONS = ['malware', 'illegal', 'abuse', 'spam', 'copyright', 'other'] as const;

export const GET = api<Ctx>(async (req, { params }) => {
  const { action } = await params;
  if (action !== 'activity') throw new ApiError(404, 'Unknown action.');
  const a = await auth(req, CAN.read);
  const rows = must(
    await db()
      .from('events')
      .select('id, at, type, actor, file_id, device, os, browser, country, city, bytes, meta')
      .eq('room_id', a.room.id)
      .neq('type', 'room_open_failed')
      .order('at', { ascending: false })
      .limit(150),
  );
  return ok({ events: rows });
});

export const POST = api<Ctx>(async (req, { params }) => {
  const { action } = await params;
  const body = await readJson(req);

  switch (action) {
    case 'leave': {
      const a = await auth(req);
      await db().from('sessions').update({ revoked_at: new Date().toISOString() }).eq('id', a.session.id);
      await db().from('push_subscriptions').delete().eq('session_id', a.session.id);
      track(a.ctx, 'room_leave', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
      broadcast(a.room.id, 'devices');
      return ok();
    }

    case 'devices': {
      const a = await auth(req);
      const op = oneOf(body.op, 'operation', ['rename', 'revoke', 'revoke_all'] as const);
      if (op === 'rename') {
        const label = str(body.label, 'Device name', { min: 1, max: LIMITS.labelMax }).trim();
        must(await db().from('sessions').update({ label }).eq('id', a.session.id));
      } else {
        if (a.session.role !== 'owner') throw new ApiError(403, 'Only owners can remove devices.');
        const now = new Date().toISOString();
        let q = db().from('sessions').update({ revoked_at: now }).eq('room_id', a.room.id).is('revoked_at', null);
        if (op === 'revoke') {
          if (!isUuid(body.id)) throw new ApiError(400, 'Invalid device.');
          q = q.eq('id', body.id);
        } else q = q.neq('id', a.session.id);
        must(await q);
        track(a.ctx, 'device_remove', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label, meta: { op } });
        broadcast(a.room.id, 'revoked');
      }
      broadcast(a.room.id, 'devices');
      return ok();
    }

    case 'links': {
      const a = await auth(req, CAN.manage);
      const kind = oneOf(body.kind, 'kind', ['pin', 'link'] as const);
      const base = { room_id: a.room.id, kind, created_by: a.session.id };

      if (kind === 'pin') {
        if (a.room.encrypted)
          throw new ApiError(400, "PINs can't carry the encryption key. Use the QR code or a link for encrypted chests.");
        await rateLimit(`pin-create:${a.room.id}`, 10);
        for (let attempt = 0; attempt < 5; attempt++) {
          const pin = generatePin();
          const res = await db().from('room_links').insert({
            ...base,
            token_hash: hmac(`pin:${pin}`),
            role: 'owner',
            max_uses: 1,
            expires_at: new Date(Date.now() + PIN_MINUTES * 60_000).toISOString(),
          });
          if (res.error?.code === '23505') continue; // collision with another active PIN
          must(res);
          track(a.ctx, 'link_create', { roomId: a.room.id, sessionId: a.session.id, meta: { kind: 'pin' } });
          return ok({ pin, expiresInMinutes: PIN_MINUTES });
        }
        throw new ApiError(503, 'Could not create a PIN. Please try again.');
      }

      const role = oneOf(body.role, 'role', ROLES);
      const maxUses = body.maxUses == null ? null : int(body.maxUses, 'Uses', 1, 10_000);
      const hours = body.expiresHours == null ? null : int(body.expiresHours, 'Expiry', 1, 24 * 365);
      const token = randomToken(24);
      must(
        await db().from('room_links').insert({
          ...base,
          token_hash: hashToken(token),
          role,
          label: str(body.label, 'Label', { max: 60, optional: true }) ?? null,
          max_uses: maxUses,
          expires_at: hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null,
        }),
      );
      track(a.ctx, 'link_create', { roomId: a.room.id, sessionId: a.session.id, meta: { kind: 'link', role } });
      broadcast(a.room.id, 'room');
      return ok({ token });
    }

    case 'revoke-link': {
      const a = await auth(req, CAN.manage);
      if (!isUuid(body.id)) throw new ApiError(400, 'Invalid link.');
      must(
        await db().from('room_links').update({ revoked_at: new Date().toISOString() }).eq('id', body.id).eq('room_id', a.room.id),
      );
      track(a.ctx, 'link_revoke', { roomId: a.room.id, sessionId: a.session.id });
      broadcast(a.room.id, 'room');
      return ok();
    }

    case 'messages': {
      const a = await auth(req, CAN.read);
      await assertNotBlocked(a.ctx);
      await rateLimit(`msg:${a.session.id}`, 30);
      const text = str(body.body, 'Message', { min: 1, max: storedTextMax(LIMITS.messageMax, a.room.encrypted) });
      must(
        await db().from('messages').insert({ room_id: a.room.id, session_id: a.session.id, author_label: a.session.label, body: text }),
      );
      track(a.ctx, 'message_send', { roomId: a.room.id, sessionId: a.session.id, actor: a.session.label });
      broadcast(a.room.id, 'messages');
      return ok();
    }

    case 'report': {
      const a = await auth(req);
      await rateLimit(`report:${a.ctx.ipHash}`, 5, 3600);
      must(
        await db().from('reports').insert({
          room_id: a.room.id,
          reason: oneOf(body.reason, 'reason', REPORT_REASONS),
          details: str(body.details, 'Details', { max: 1000, optional: true }) ?? null,
          visitor_id: a.ctx.visitorId,
          ip_hash: a.ctx.ipHash,
        }),
      );
      track(a.ctx, 'report', { roomId: a.room.id, sessionId: a.session.id });
      return ok();
    }

    case 'push': {
      const a = await auth(req);
      const endpoint = str(body.endpoint, 'Endpoint', { max: 1000 });
      let host = '';
      try {
        const url = new URL(endpoint);
        if (url.protocol === 'https:') host = url.hostname;
      } catch {}
      if (!PUSH_HOSTS.test(host)) throw new ApiError(400, 'Unsupported push service.');
      if (body.subscribe === false) {
        must(await db().from('push_subscriptions').delete().eq('endpoint', endpoint).eq('session_id', a.session.id));
      } else {
        must(
          await db()
            .from('push_subscriptions')
            .upsert({ endpoint, session_id: a.session.id, room_id: a.room.id }, { onConflict: 'endpoint' }),
        );
      }
      return ok();
    }
  }
  throw new ApiError(404, 'Unknown action.');
});
