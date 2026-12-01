import { after } from './after';
import { vapidHeaders } from '@shared/vapid';
import { db } from './db';

/** Sends a payload-less push ("something new in your chest") to the room's other devices. */
export function notifyRoom(roomId: string, exceptSessionId: string) {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@example.com';

  after(async () => {
    const { data } = await db()
      .from('push_subscriptions')
      .select('id, endpoint')
      .eq('room_id', roomId)
      .neq('session_id', exceptSessionId);
    await Promise.all(
      (data ?? []).map(async (sub: { id: string; endpoint: string }) => {
        try {
          const res = await fetch(sub.endpoint, { method: 'POST', headers: vapidHeaders(sub.endpoint, subject, pub, priv) });
          if (res.status === 404 || res.status === 410) await db().from('push_subscriptions').delete().eq('id', sub.id);
        } catch (err) {
          console.error('push failed', err);
        }
      }),
    );
  });
}
