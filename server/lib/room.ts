import { CAN } from '@shared/constants';
import { db, must } from './db';
import { getSettings } from './settings';
import { removeFiles, type StoredFile } from './storage';
import type { Auth } from './session';

const FILE_COLUMNS =
  'id, name, mime, size, parts, uploader_label, uploaded_by, max_downloads, downloads, expires_at, deleted_at, purge_at, created_at';

export interface FileRow {
  id: string;
  room_id: string;
  name: string;
  mime: string | null;
  size: number;
  parts: number;
  status: 'pending' | 'ready';
  uploaded_by: string | null;
  uploader_label: string | null;
  max_downloads: number | null;
  downloads: number;
  expires_at: string | null;
  deleted_at: string | null;
  purge_at: string | null;
  created_at: string;
}

/** Bytes counted against the room quota (ready files, including the trash, plus pending uploads). */
export async function roomUsage(roomId: string) {
  const rows = must(
    await db()
      .from('files')
      .select('size')
      .eq('room_id', roomId)
      .or(`purge_at.is.null,purge_at.gt.${new Date().toISOString()}`),
  ) as { size: number }[];
  return rows.reduce((sum, r) => sum + Number(r.size), 0);
}

/** Everything a device needs to render the chest, filtered by its role. */
export async function roomStatus({ room, session }: Auth) {
  const now = new Date().toISOString();
  const canRead = CAN.read.includes(session.role);
  const isOwner = session.role === 'owner';

  let filesQuery = db()
    .from('files')
    .select(FILE_COLUMNS)
    .eq('room_id', room.id)
    .eq('status', 'ready')
    .order('created_at', { ascending: false })
    .limit(2000);
  if (!canRead) filesQuery = filesQuery.eq('uploaded_by', session.id);

  const [files, snippets, messages, devices, links, settings, usage] = await Promise.all([
    filesQuery,
    canRead
      ? db()
          .from('snippets')
          .select('id, title, body, burn, version, author_label, created_at, updated_at')
          .eq('room_id', room.id)
          .order('updated_at', { ascending: false })
          .limit(500)
      : null,
    canRead
      ? db()
          .from('messages')
          .select('id, session_id, author_label, body, created_at')
          .eq('room_id', room.id)
          .order('id', { ascending: false })
          .limit(100)
      : null,
    db()
      .from('sessions')
      .select('id, label, device, country, role, public_mode, last_seen_at, created_at')
      .eq('room_id', room.id)
      .is('revoked_at', null)
      .gt('expires_at', now)
      .order('last_seen_at', { ascending: false }),
    isOwner
      ? db()
          .from('room_links')
          .select('id, kind, role, label, max_uses, uses, expires_at, created_at')
          .eq('room_id', room.id)
          .is('revoked_at', null)
          .order('created_at', { ascending: false })
      : null,
    getSettings(),
    roomUsage(room.id),
  ]);

  const allFiles = (must(files) ?? []) as Omit<FileRow, 'room_id' | 'status'>[];
  const live = allFiles.filter((f) => !f.deleted_at && !(f.expires_at && f.expires_at < now));
  const trash = canRead ? allFiles.filter((f) => f.deleted_at && f.purge_at && f.purge_at > now) : [];
  const usableLinks = ((links && must(links)) ?? []) as { kind: string; uses: number; max_uses: number | null; expires_at: string | null }[];

  return {
    room: {
      id: room.id,
      encrypted: room.encrypted,
      kdfSalt: room.kdf_salt,
      ttlDays: room.ttl_days,
      expiresAt: room.expires_at,
      createdAt: room.created_at,
      hasPassword: !!room.password_hash,
      quotaBytes: room.quota_bytes ?? settings.room_quota_mb * 1024 * 1024,
      usageBytes: usage,
    },
    me: { sessionId: session.id, role: session.role, label: session.label, publicMode: session.public_mode },
    files: live,
    trash,
    snippets: ((snippets && must(snippets)) ?? []).map((s: { burn: boolean; body: string }) =>
      s.burn ? { ...s, body: '' } : s,
    ),
    messages: ((messages && must(messages)) ?? []).reverse(),
    // Upload-only visitors (file requests) see just their own device.
    devices: (must(devices) as { id: string; last_seen_at: string }[]).filter((d) => canRead || d.id === session.id).map((d) => ({
      ...d,
      online: Date.now() - new Date(d.last_seen_at).getTime() < 120_000,
    })),
    links: usableLinks.filter(
      (l) => !(l.expires_at && l.expires_at < now) && !(l.max_uses !== null && l.uses >= l.max_uses),
    ),
    limits: {
      uploadsEnabled: settings.uploads_enabled,
      maxFileBytes: settings.max_file_mb * 1024 * 1024,
      maxTtlDays: settings.max_room_ttl_days,
      trashHours: settings.trash_hours,
      announcement: settings.announcement,
    },
  };
}

/** Removes a room's storage objects, then the room row (everything else cascades). */
export async function destroyRoom(roomId: string) {
  const files = must(await db().from('files').select('id, room_id, parts, part_ids').eq('room_id', roomId)) as StoredFile[];
  await removeFiles(files);
  must(await db().from('rooms').delete().eq('id', roomId));
}
