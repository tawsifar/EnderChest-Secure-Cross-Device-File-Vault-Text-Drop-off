'use client';
import { loadSession, visitorId } from './store';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

type Opts = { token?: string | null; account?: string | null; body?: unknown; method?: string; headers?: Record<string, string> };

/** JSON fetch with the device session, visitor id and friendly errors. */
export async function call<T = Record<string, unknown>>(path: string, opts: Opts = {}): Promise<T> {
  const session = loadSession();
  const token = opts.token === undefined ? session?.token : opts.token;
  const headers: Record<string, string> = {
    'x-ec-visitor': visitorId(session?.publicMode),
    'x-ec-tz': Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    ...opts.headers,
  };
  if (token) headers.authorization = `Bearer ${token}`;
  if (opts.account) headers['x-account-token'] = opts.account;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, navigator.onLine ? 'Network error. Please try again.' : "You're offline.", {});
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (data.sessionEnded) window.dispatchEvent(new CustomEvent('ec:session-ended', { detail: data.error }));
    throw new ApiError(res.status, String(data.error || `Request failed (${res.status})`), data);
  }
  return data as T;
}

/** Reports uncaught browser errors to the admin error log. */
export function installErrorReporting() {
  let sent = 0;
  const report = (message: string, stack?: string) => {
    if (sent++ > 10) return;
    navigator.sendBeacon?.(
      '/api/telemetry/error',
      new Blob([JSON.stringify({ message: message.slice(0, 2000), stack: stack?.slice(0, 8000), url: location.pathname })], {
        type: 'application/json',
      }),
    );
  };
  window.addEventListener('error', (e) => report(e.message || 'Error', e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (r instanceof ApiError) return; // already shown to the user
    report(r?.message || String(r), r?.stack);
  });
}
