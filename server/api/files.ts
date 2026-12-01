import { randomUUID } from 'node:crypto';
import { CAN, LIMITS, partCount, storedSize } from '@shared/constants';
import { db, must } from '@server/lib/db';
import { assertNotBlocked, rateLimit } from '@server/lib/guard';
import { ApiError, api, cleanName, int, ok, readJson, str } from '@server/lib/http';
import { roomUsage } from '@server/lib/room';
import { auth } from '@server/lib/session';
import { getSettings } from '@server/lib/settings';

/** Starts an upload: reserves quota and returns the file id. Parts are signed via /api/files/:id/parts. */
export const POST = api(async (req) => {
  const a = await auth(req, CAN.upload);
  const { room, session } = a;
  await assertNotBlocked(a.ctx);
  await rateLimit(`upload:${session.id}`, 120);
  const settings = await getSettings();
  if (!settings.uploads_enabled) throw new ApiError(503, 'Uploads are paused right now. Please try again later.');

  const body = await readJson(req);
  const maxBytes = settings.max_file_mb * 1024 * 1024;
  const size = int(body.size, 'File size', 0, maxBytes);
  const rawName = str(body.name, 'File name', { min: 1, max: room.encrypted ? 4000 : 1000 });
  const mime = room.encrypted ? null : (str(body.mime, 'Type', { max: 100, optional: true }) ?? null);
  const maxDownloads = body.maxDownloads == null ? null : int(body.maxDownloads, 'Download limit', 1, 1000);
  const expiresHours = body.expiresHours == null ? null : int(body.expiresHours, 'File expiry', 1, 24 * 365);

  const [{ count }, usage] = await Promise.all([
    db().from('files').select('id', { count: 'exact', head: true }).eq('room_id', room.id),
    roomUsage(room.id),
  ]);
  if ((count ?? 0) >= LIMITS.filesPerRoom) throw new ApiError(413, 'This chest has reached its file limit.');
  const quota = room.quota_bytes ?? settings.room_quota_mb * 1024 * 1024;
  if (usage + storedSize(size, room.encrypted) > quota) throw new ApiError(413, 'This chest is full. Delete some files first.');

  const id = randomUUID();
  must(
    await db().from('files').insert({
      id,
      room_id: room.id,
      name: room.encrypted ? rawName : cleanName(rawName),
      mime,
      size,
      parts: partCount(size),
      uploaded_by: session.id,
      uploader_label: session.label,
      max_downloads: maxDownloads,
      expires_at: expiresHours ? new Date(Date.now() + expiresHours * 3_600_000).toISOString() : null,
      purge_at: new Date(Date.now() + 86_400_000).toISOString(), // abandoned uploads are purged after a day
    }),
  );
  return ok({ id, parts: partCount(size) }, 201);
});
