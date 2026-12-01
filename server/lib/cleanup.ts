import { db, must } from './db';
import { destroyRoom } from './room';
import { getSettings } from './settings';
import { removeFiles, type StoredFile } from './storage';

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * Deletes expired chests, purges trashed/expired/abandoned files from storage, and trims old rows.
 * Batched so a single run stays well inside a serverless time limit; the daily cron catches up.
 */
export async function runCleanup() {
  const now = new Date().toISOString();
  const { event_retention_days } = await getSettings(true);

  const rooms = must(await db().from('rooms').select('id').lt('expires_at', now).limit(100)) as { id: string }[];
  for (const r of rooms) await destroyRoom(r.id);

  const files = must(await db().from('files').select('id, room_id, parts, part_ids').lt('purge_at', now).limit(200)) as StoredFile[];
  if (files.length) {
    await removeFiles(files);
    must(await db().from('files').delete().in('id', files.map((f) => f.id)));
  }

  await Promise.all([
    db().from('sessions').delete().lt('expires_at', ago(86_400_000)),
    db().from('sessions').delete().lt('revoked_at', ago(7 * 86_400_000)),
    db().from('room_links').delete().lt('expires_at', ago(86_400_000)),
    db().from('room_links').delete().lt('revoked_at', ago(86_400_000)),
    db().from('events').delete().lt('at', ago(event_retention_days * 86_400_000)),
    db().from('app_errors').delete().lt('at', ago(30 * 86_400_000)),
    db().from('rate_limits').delete().lt('window_start', ago(86_400_000)),
  ]);

  return { roomsDeleted: rooms.length, filesPurged: files.length };
}
