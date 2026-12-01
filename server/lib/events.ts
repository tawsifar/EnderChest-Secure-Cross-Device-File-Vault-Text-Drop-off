import { after } from './after';
import { db } from './db';
import type { Ctx } from './context';

export type EventType =
  | 'visit'
  | 'room_create'
  | 'room_open'
  | 'room_open_failed'
  | 'room_join'
  | 'room_leave'
  | 'room_delete'
  | 'room_update'
  | 'link_create'
  | 'link_revoke'
  | 'device_remove'
  | 'file_upload'
  | 'file_download'
  | 'file_delete'
  | 'file_restore'
  | 'snippet_save'
  | 'snippet_delete'
  | 'snippet_reveal'
  | 'message_send'
  | 'report'
  | 'account_save';

interface Fields {
  roomId?: string;
  sessionId?: string;
  fileId?: string;
  actor?: string;
  bytes?: number;
  meta?: Record<string, unknown>;
}

/** Records an analytics event after the response is sent. Never throws. */
export function track(ctx: Ctx, type: EventType, f: Fields = {}) {
  after(async () => {
    const { error } = await db().from('events').insert({
      type,
      room_id: f.roomId ?? null,
      session_id: f.sessionId ?? null,
      file_id: f.fileId ?? null,
      actor: f.actor ?? null,
      bytes: f.bytes ?? null,
      meta: f.meta ?? null,
      visitor_id: ctx.visitorId,
      ip_hash: ctx.ipHash,
      country: ctx.country,
      region: ctx.region,
      city: ctx.city,
      device: ctx.device.device,
      os: ctx.device.os,
      browser: ctx.device.browser,
      referrer: ctx.referrer,
    });
    if (error) console.error('track failed', error.message);
  });
}
