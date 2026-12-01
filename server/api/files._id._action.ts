import { CAN, storedSize } from '@shared/constants';
import { db, must } from '@server/lib/db';
import { track } from '@server/lib/events';
import { ApiError, api, isUuid, ok, readJson } from '@server/lib/http';
import { notifyRoom } from '@server/lib/push';
import { broadcast } from '@server/lib/realtime';
import type { FileRow } from '@server/lib/room';
import { auth, touchRoom, type Auth } from '@server/lib/session';
import { getSettings } from '@server/lib/settings';
import { openPart, signDownloads, signUploads, storedParts, verifyPartToken } from '@server/lib/storage';

type Ctx = { params: Promise<{ id: string; action?: string[] }> };
type FileWithParts = FileRow & { part_ids: string[] | null };

async function load(a: Auth, id: string) {
  if (!isUuid(id)) throw new ApiError(400, 'Invalid file.');
  const data = must(await db().from('files').select('*').eq('id', id).eq('room_id', a.room.id).maybeSingle());
  if (!data) throw new ApiError(404, 'File not found.');
  return data as FileRow;
}

const isLive = (f: FileRow) =>
  f.status === 'ready' && !f.deleted_at && !(f.expires_at && new Date(f.expires_at).getTime() < Date.now());

/** Download: returns short-lived signed URLs for every part and enforces download limits. */
export const GET = api<Ctx>(async (req, { params }) => {
  const { id, action } = await params;
  if (action?.[0] === 'part') return streamPart(req, id, Number(action[1]));
  const a = await auth(req, CAN.read);
  const f = await load(a, id);
  if (!isLive(f)) throw new ApiError(410, 'This file is no longer available.');

  if (f.max_downloads !== null) {
    if (f.downloads >= f.max_downloads) throw new ApiError(410, 'This file has reached its download limit.');
    const last = f.downloads + 1 >= f.max_downloads;
    const claimed = must(
      await db()
        .from('files')
        .update({
          downloads: f.downloads + 1,
          // Burn after the last allowed download; objects go once the signed URLs expire.
          ...(last ? { deleted_at: new Date().toISOString(), purge_at: new Date(Date.now() + 6 * 60_000).toISOString() } : {}),
        })
        .eq('id', f.id)
        .eq('downloads', f.downloads)
        .select('id'),
    ) as unknown[];
    if (!claimed.length) throw new ApiError(409, 'Someone else is downloading this file. Try again.');
    if (last) broadcast(a.room.id, 'files');
  } else {
    await db().from('files').update({ downloads: f.downloads + 1 }).eq('id', f.id);
  }

  const preview = new URL(req.url).searchParams.has('preview');
  const signed = await signDownloads(f, a.room.encrypted || preview ? undefined : f.name.split('/').pop());
  track(a.ctx, 'file_download', {
    roomId: a.room.id,
    sessionId: a.session.id,
    fileId: f.id,
    actor: a.session.label,
    bytes: f.size,
    meta: preview ? { preview: true } : undefined,
  });
  return ok({ ...signed, parts: f.parts, size: f.size });
});

export const POST = api<Ctx>(async (req, { params }) => {
  const { id, action } = await params;
  const op = action?.[0];

  if (op === 'parts') {
    const a = await auth(req, CAN.upload);
    const f = await load(a, id);
    if (f.status !== 'pending' || f.uploaded_by !== a.session.id) throw new ApiError(409, 'This upload is not open.');
    const { indexes } = await readJson(req);
    if (
      !Array.isArray(indexes) ||
      indexes.length < 1 ||
      indexes.length > 50 ||
      !indexes.every((i) => Number.isInteger(i) && i >= 0 && i < f.parts)
    )
      throw new ApiError(400, 'Invalid part numbers.');
    const origin = req.headers.get('origin') || new URL(req.url).origin;
    return ok({ urls: await signUploads(a.room.id, f.id, indexes as number[], origin) });
  }

  if (op === 'complete') {
    const a = await auth(req, CAN.upload);
    const f = await load(a, id);
    if (f.status !== 'pending' || f.uploaded_by !== a.session.id) throw new ApiError(409, 'This upload is not open.');
    const stored = await storedParts(a.room.id, f.id);
    if (!stored.contiguous || stored.count !== f.parts || stored.bytes !== storedSize(Number(f.size), a.room.encrypted))
      throw new ApiError(400, 'The upload is incomplete. Please retry.', { stored: { count: stored.count, bytes: stored.bytes } });
    must(await db().from('files').update({ status: 'ready', purge_at: f.expires_at, part_ids: stored.ids }).eq('id', f.id));
    track(a.ctx, 'file_upload', { roomId: a.room.id, sessionId: a.session.id, fileId: f.id, actor: a.session.label, bytes: f.size });
    broadcast(a.room.id, 'files');
    notifyRoom(a.room.id, a.session.id);
    touchRoom(a.room);
    return ok();
  }

  if (op === 'restore') {
    const a = await auth(req, CAN.edit);
    const f = await load(a, id);
    if (!f.deleted_at || !f.purge_at || new Date(f.purge_at).getTime() < Date.now())
      throw new ApiError(410, 'This file can no longer be restored.');
    if (f.max_downloads !== null && f.downloads >= f.max_downloads)
      throw new ApiError(410, 'This file reached its download limit and was removed.');
    must(await db().from('files').update({ deleted_at: null, purge_at: f.expires_at }).eq('id', f.id));
    track(a.ctx, 'file_restore', { roomId: a.room.id, sessionId: a.session.id, fileId: f.id, actor: a.session.label });
    broadcast(a.room.id, 'files');
    return ok();
  }

  throw new ApiError(404, 'Unknown action.');
});

/** Moves a file to the trash (or cancels a pending upload). */
export const DELETE = api<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const a = await auth(req);
  const f = await load(a, id);
  const own = f.uploaded_by === a.session.id;
  if (!CAN.edit.includes(a.session.role) && !own) throw new ApiError(403, "You can't delete this file.");

  if (f.status === 'pending') {
    must(await db().from('files').update({ purge_at: new Date().toISOString() }).eq('id', f.id));
    return ok();
  }
  if (f.deleted_at) throw new ApiError(409, 'This file is already in the trash.');
  const { trash_hours } = await getSettings();
  must(
    await db()
      .from('files')
      .update({ deleted_at: new Date().toISOString(), purge_at: new Date(Date.now() + trash_hours * 3_600_000).toISOString() })
      .eq('id', f.id),
  );
  track(a.ctx, 'file_delete', { roomId: a.room.id, sessionId: a.session.id, fileId: f.id, actor: a.session.label });
  broadcast(a.room.id, 'files');
  return ok();
});

/**
 * Streams one stored part from Drive. Authorized by the short-lived signed token from the download
 * endpoint (so it works as a plain URL for previews and direct downloads), not by the session header.
 */
async function streamPart(req: Request, id: string, index: number) {
  const url = new URL(req.url);
  if (!isUuid(id) || !Number.isInteger(index) || index < 0 || !verifyPartToken(id, index, url.searchParams.get('t')))
    throw new ApiError(403, 'This download link has expired. Please try again.');
  const f = must(await db().from('files').select('*').eq('id', id).maybeSingle()) as FileWithParts | null;
  const driveId = f?.part_ids?.[index];
  if (!f || !driveId || (f.deleted_at && f.max_downloads === null)) throw new ApiError(410, 'This file is no longer available.');
  const upstream = await openPart(driveId);
  const name = url.searchParams.get('dl');
  const headers = new Headers({
    'content-type': f.parts === 1 && f.mime ? f.mime : 'application/octet-stream',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  });
  const length = upstream.headers.get('content-length');
  if (length) headers.set('content-length', length);
  if (name) {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    headers.set('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  return new Response(upstream.body, { headers });
}
