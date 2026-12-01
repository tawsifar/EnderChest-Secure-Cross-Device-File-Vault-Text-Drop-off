// Private Google Drive storage. Every file part is its own Drive file inside one app folder,
// tagged with appProperties so the server can find and verify parts without trusting the browser.
// Nothing is ever shared publicly: downloads stream through the server after a token check.
import { createHmac } from 'node:crypto';
import { safeEqual } from '@shared/secure';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'EnderChest Storage';

export interface StoredFile {
  id: string;
  room_id: string;
  parts: number;
  part_ids?: string[] | null;
}

// ---------- Auth ----------

let token: { value: string; expires: number } | null = null;

async function accessToken() {
  if (token && token.expires - 60_000 > Date.now()) return token.value;
  const refresh = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || process.env.MASTER_GOOGLE_DRIVE_REFRESH_TOKEN)?.trim();
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!refresh || !id || !secret) throw new Error('Google Drive is not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN)');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`Drive token refresh failed: ${data.error_description || data.error || res.status}`);
  token = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return token.value;
}

async function drive(path: string, init: RequestInit = {}, base = DRIVE) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken()}`, ...(init.headers as Record<string, string>) },
  });
  if (res.status === 401) token = null; // force a refresh next time
  return res;
}

async function driveJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await drive(path, init);
  if (!res.ok) throw new Error(`Drive ${init?.method ?? 'GET'} ${path.split('?')[0]} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

// ---------- App folder ----------

let folderId: string | null = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim() || null;

async function folder() {
  if (folderId) return folderId;
  const q = encodeURIComponent(`appProperties has { key='ec_root' and value='1' } and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await driveJson<{ files: { id: string }[] }>(`/files?q=${q}&fields=files(id)&pageSize=1`);
  folderId =
    found.files[0]?.id ??
    (
      await driveJson<{ id: string }>('/files?fields=id', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { ec_root: '1' } }),
      })
    ).id;
  return folderId;
}

// ---------- Uploads ----------

/**
 * One resumable upload session per part. The browser PUTs the part straight to Drive.
 * Drive only allows the browser's request if the session was opened with the same Origin.
 */
export async function signUploads(roomId: string, fileId: string, indexes: number[], origin: string) {
  const parent = await folder();
  return Promise.all(
    indexes.map(async (index) => {
      const res = await drive(
        '/files?uploadType=resumable&fields=id,size',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-upload-content-type': 'application/octet-stream', origin },
          body: JSON.stringify({
            name: `${fileId}.${index}`,
            parents: [parent],
            appProperties: { ec_file: fileId, ec_part: String(index), ec_room: roomId },
          }),
        },
        UPLOAD,
      );
      const url = res.headers.get('location');
      if (!res.ok || !url) throw new Error(`Could not start Drive upload: ${res.status} ${await res.text()}`);
      return { index, url };
    }),
  );
}

/** Finds the parts that really reached Drive. Duplicate parts (from retries) are removed, newest kept. */
export async function storedParts(_roomId: string, fileId: string) {
  const q = encodeURIComponent(`appProperties has { key='ec_file' and value='${fileId.replace(/[^0-9a-f-]/gi, '')}' } and trashed=false`);
  const { files } = await driveJson<{ files: { id: string; size?: string; createdTime: string; appProperties?: Record<string, string> }[] }>(
    `/files?q=${q}&fields=files(id,size,createdTime,appProperties)&pageSize=1000&orderBy=createdTime desc`,
  );
  const byPart = new Map<number, (typeof files)[number]>();
  const extras: string[] = [];
  for (const f of files) {
    const part = Number(f.appProperties?.ec_part);
    if (!Number.isInteger(part) || byPart.has(part)) extras.push(f.id);
    else byPart.set(part, f);
  }
  await deleteIds(extras);
  const ordered = [...byPart.entries()].sort(([a], [b]) => a - b);
  return {
    count: ordered.length,
    bytes: ordered.reduce((s, [, f]) => s + Number(f.size ?? 0), 0),
    ids: ordered.map(([, f]) => f.id),
    contiguous: ordered.every(([part], i) => part === i),
  };
}

// ---------- Downloads ----------

const TOKEN_TTL_MS = 5 * 60_000;

function signPart(fileId: string, index: number, exp: number) {
  const secret = (process.env.APP_SECRET || process.env.SESSION_SECRET || '').trim();
  return createHmac('sha256', secret).update(`dl:${fileId}:${index}:${exp}`).digest('base64url');
}

export function verifyPartToken(fileId: string, index: number, t: string | null) {
  const [exp, sig] = (t || '').split('.');
  return !!exp && !!sig && Number(exp) > Date.now() && safeEqual(sig, signPart(fileId, index, Number(exp)));
}

/** Short-lived (5 min) links to the server's streaming endpoint, one per part. */
export async function signDownloads(f: StoredFile, downloadName?: string) {
  const exp = Date.now() + TOKEN_TTL_MS;
  const url = (i: number) => `/api/files/${f.id}/part/${i}?t=${exp}.${signPart(f.id, i, exp)}`;
  const urls = Array.from({ length: f.parts }, (_, i) => url(i));
  const direct = downloadName && f.parts === 1 ? `${urls[0]}&dl=${encodeURIComponent(downloadName)}` : null;
  return { urls, direct };
}

/** Streams one part from Drive. */
export async function openPart(driveId: string) {
  const res = await drive(`/files/${encodeURIComponent(driveId)}?alt=media&acknowledgeAbuse=true`);
  if (!res.ok || !res.body) throw new Error(`Drive download failed: ${res.status}`);
  return res;
}

// ---------- Deletion & quota ----------

async function deleteIds(ids: string[]) {
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(
      ids.slice(i, i + 10).map(async (id) => {
        const res = await drive(`/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error(`Drive delete failed: ${res.status}`);
      }),
    );
  }
}

/** Deletes every stored part of the given files (including parts of unfinished uploads). */
export async function removeFiles(files: StoredFile[]) {
  const ids = files.flatMap((f) => f.part_ids ?? []);
  const unfinished = files.filter((f) => !f.part_ids?.length);
  for (const f of unfinished) ids.push(...(await storedParts(f.room_id, f.id)).ids);
  await deleteIds(ids);
}

/** Drive account usage, for the admin storage page. */
export async function driveQuota() {
  try {
    const { storageQuota } = await driveJson<{ storageQuota: { limit?: string; usage: string } }>('/about?fields=storageQuota');
    return { usage: Number(storageQuota.usage), limit: storageQuota.limit ? Number(storageQuota.limit) : null };
  } catch (err) {
    console.error('drive quota failed', err);
    return null;
  }
}
