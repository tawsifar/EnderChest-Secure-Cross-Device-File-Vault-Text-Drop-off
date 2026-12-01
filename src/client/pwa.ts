'use client';
import { fromB64 } from '@shared/b64';
import { call } from './api';
import { config } from './config';

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export const pushSupported = () =>
  typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window && !!config().vapidPublicKey;

export async function pushEnabled() {
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

export async function enablePush() {
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await registerServiceWorker());
  if (!reg) throw new Error('Notifications are not supported in this browser.');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site.');
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromB64(config().vapidPublicKey!) as BufferSource,
    }));
  await call('/api/room/push', { body: { endpoint: sub.endpoint } });
}

export async function disablePush() {
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await call('/api/room/push', { body: { endpoint: sub.endpoint, subscribe: false } }).catch(() => {});
  await sub.unsubscribe();
}

export interface SharedItems {
  files: File[];
  text: string;
}

/** Reads (and clears) items the OS share sheet sent to the installed app via the service worker. */
export async function takeSharedItems(): Promise<SharedItems> {
  const out: SharedItems = { files: [], text: '' };
  if (!('caches' in window)) return out;
  const cache = await caches.open('share-inbox');
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (!res) continue;
    if (res.headers.get('x-kind') === 'text') out.text += (out.text ? '\n' : '') + (await res.text());
    else {
      const blob = await res.blob();
      out.files.push(new File([blob], decodeURIComponent(res.headers.get('x-name') || 'shared-file'), { type: blob.type }));
    }
    await cache.delete(req);
  }
  return out;
}
