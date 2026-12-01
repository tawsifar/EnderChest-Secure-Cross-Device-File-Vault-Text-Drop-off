'use client';
import { PART_SIZE } from '@shared/constants';
import { ApiError, call } from './api';
import { decryptBytes, encryptBytes, encryptText } from './e2e';

const CONCURRENCY = 3;
const MAX_RETRIES = 6;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves when the browser is back online (the "offline queue"). */
export const waitOnline = () =>
  navigator.onLine ? Promise.resolve() : new Promise<void>((r) => window.addEventListener('online', () => r(), { once: true }));

function put(url: string, body: Uint8Array, contentType: string, onProgress: (n: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', contentType); // Drive upload sessions accept only standard headers
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error('network'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    xhr.send(body as BlobPart as XMLHttpRequestBodyInit);
  });
}

export interface UploadOptions {
  maxDownloads?: number | null;
  expiresHours?: number | null;
}

/**
 * Uploads a file as 8 MiB parts straight to storage (encrypting each part in encrypted chests).
 * Retries each part, pauses while offline and resumes automatically when the connection returns.
 */
export async function uploadFile(
  file: Blob,
  name: string,
  opts: UploadOptions,
  key: CryptoKey | null,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
) {
  const mime = file.type || 'application/octet-stream';
  const { id, parts } = await call<{ id: string; parts: number }>('/api/files', {
    body: {
      name: key ? await encryptText(key, JSON.stringify({ name, mime })) : name,
      mime: key ? undefined : mime,
      size: file.size,
      maxDownloads: opts.maxDownloads ?? undefined,
      expiresHours: opts.expiresHours ?? undefined,
    },
  });

  const loaded = new Array<number>(parts).fill(0);
  const report = () => onProgress(Math.min(file.size, loaded.reduce((a, b) => a + b, 0)), file.size);
  const urls = new Map<number, string>();
  const queue = Array.from({ length: parts }, (_, i) => i);
  let signing: Promise<void> | null = null;

  const urlFor = async (index: number) => {
    while (!urls.has(index)) {
      if (!signing) {
        const batch = [index, ...queue.filter((i) => !urls.has(i) && i !== index)].slice(0, 20);
        signing = call<{ urls: { index: number; url: string }[] }>(`/api/files/${id}/parts`, { body: { indexes: batch } })
          .then((r) => r.urls.forEach((u) => urls.set(u.index, u.url)))
          .finally(() => (signing = null));
      }
      await signing;
    }
    return urls.get(index)!;
  };

  const sendPart = async (index: number) => {
    const slice = file.slice(index * PART_SIZE, (index + 1) * PART_SIZE);
    let body = new Uint8Array(await slice.arrayBuffer());
    if (key) body = await encryptBytes(key, body);
    const type = !key && parts === 1 ? mime : 'application/octet-stream';
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      await waitOnline();
      try {
        await put(await urlFor(index), body, type, (n) => ((loaded[index] = (n / body.length) * slice.size), report()), signal);
        loaded[index] = slice.size;
        report();
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError' || attempt >= MAX_RETRIES) throw err;
        loaded[index] = 0;
        urls.delete(index); // the signed URL may have expired; get a fresh one
        await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      }
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, parts) }, async () => {
        for (let i = queue.shift(); i !== undefined; i = queue.shift()) await sendPart(i);
      }),
    );
    for (let attempt = 0; ; attempt++) {
      try {
        await call(`/api/files/${id}/complete`, { body: {} });
        return id;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 0 || attempt > 5) throw err;
        await waitOnline();
      }
    }
  } catch (err) {
    call(`/api/files/${id}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

interface DownloadInfo {
  urls: string[];
  direct: string | null;
  parts: number;
  size: number;
}

export const getDownload = (fileId: string, preview = false) =>
  call<DownloadInfo>(`/api/files/${fileId}${preview ? '?preview=1' : ''}`);

/** Fetches every part (decrypting if needed) into one Blob. */
export async function assemble(info: DownloadInfo, mime: string, key: CryptoKey | null, onProgress?: (loaded: number, total: number) => void) {
  const chunks: Uint8Array[] = new Array(info.parts);
  let done = 0;
  const queue = info.urls.map((u, i) => [u, i] as const);
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, info.parts) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const [url, i] = job;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
        let bytes = new Uint8Array(await res.arrayBuffer());
        if (key) bytes = await decryptBytes(key, bytes);
        chunks[i] = bytes;
        done += bytes.length;
        onProgress?.(done, info.size);
      }
    }),
  );
  return new Blob(chunks as BlobPart[], { type: mime });
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  saveUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function saveUrl(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name.split('/').pop() || 'file';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
