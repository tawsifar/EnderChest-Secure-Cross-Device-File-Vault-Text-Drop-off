'use client';
import type { Role } from '@shared/constants';

export interface StoredSession {
  token: string;
  roomId: string;
  role: Role;
  encrypted: boolean;
  kdfSalt: string | null;
  publicMode: boolean;
  key?: string; // raw AES key (base64url) for encrypted chests
  code?: string; // shown for sharing; never stored in public mode
  title?: string;
  openedAt: number;
}

const SESSION = 'ec.session';
const RECENT = 'ec.recent';
const VISITOR = 'ec.visitor';

const read = <T,>(s: Storage, k: string): T | null => {
  try {
    return JSON.parse(s.getItem(k) || 'null');
  } catch {
    return null;
  }
};

/** Public-computer sessions live in sessionStorage, so closing the tab wipes them. */
export function loadSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  return read<StoredSession>(sessionStorage, SESSION) ?? read<StoredSession>(localStorage, SESSION);
}

export function saveSession(s: StoredSession) {
  clearSession();
  if (s.publicMode) {
    sessionStorage.setItem(SESSION, JSON.stringify({ ...s, code: undefined }));
    return;
  }
  localStorage.setItem(SESSION, JSON.stringify(s));
  const recent = loadRecent().filter((r) => r.roomId !== s.roomId);
  localStorage.setItem(RECENT, JSON.stringify([s, ...recent].slice(0, 8)));
}

export function clearSession() {
  sessionStorage.removeItem(SESSION);
  localStorage.removeItem(SESSION);
}

export const loadRecent = () => (typeof window === 'undefined' ? [] : (read<StoredSession[]>(localStorage, RECENT) ?? []));

export function forgetRecent(roomId: string) {
  localStorage.setItem(RECENT, JSON.stringify(loadRecent().filter((r) => r.roomId !== roomId)));
}

export function renameRecent(roomId: string, title: string) {
  localStorage.setItem(RECENT, JSON.stringify(loadRecent().map((r) => (r.roomId === roomId ? { ...r, title } : r))));
}

/** Wipes everything EnderChest stored on this device. */
export function wipeDevice() {
  for (const s of [localStorage, sessionStorage])
    Object.keys(s)
      .filter((k) => k.startsWith('ec.'))
      .forEach((k) => s.removeItem(k));
}

/** Anonymous analytics id. Public mode keeps it in sessionStorage only. */
export function visitorId(publicMode = false) {
  const store = publicMode ? sessionStorage : localStorage;
  let id = store.getItem(VISITOR) || localStorage.getItem(VISITOR) || sessionStorage.getItem(VISITOR);
  if (!id) {
    id = crypto.randomUUID();
    store.setItem(VISITOR, id);
  }
  return id;
}

export const pref = {
  get: (k: string, fallback = '') => (typeof window === 'undefined' ? fallback : (localStorage.getItem(`ec.pref.${k}`) ?? fallback)),
  set: (k: string, v: string) => localStorage.setItem(`ec.pref.${k}`, v),
};
