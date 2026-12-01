import { after } from './after';
import { db } from './db';

export type RoomEvent = 'files' | 'snippets' | 'messages' | 'devices' | 'room' | 'revoked' | 'deleted';

/**
 * Tells every open device in a room that something changed. Payloads carry no content,
 * only what to refetch, so listening on a channel leaks nothing.
 * shortcut: public broadcast channel keyed by the unguessable room UUID; switch to
 * Realtime Authorization (private channels) if room IDs ever become visible.
 */
export function broadcast(roomId: string, event: RoomEvent, payload: Record<string, string> = {}) {
  after(async () => {
    const channel = db().channel(`room:${roomId}`);
    try {
      await channel.httpSend('change', { what: event, ...payload });
    } catch (err) {
      console.error('broadcast failed', err);
    } finally {
      db().removeChannel(channel);
    }
  });
}
