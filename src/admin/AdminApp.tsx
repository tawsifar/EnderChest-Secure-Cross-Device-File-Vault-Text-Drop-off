import { useCallback, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { ChestLogo } from '@/components/ui';
import { Audit, Errors, Events, Moderation, Overview, RoomDetail, Rooms, SettingsPage, Storage } from './pages';

// ---------- Tiny router (history API) ----------

const listeners = new Set<() => void>();
export function navigate(href: string) {
  history.pushState(null, '', href);
  listeners.forEach((l) => l());
  window.scrollTo(0, 0);
}

function useLocation() {
  const [loc, setLoc] = useState(() => location.pathname + location.search);
  useEffect(() => {
    const update = () => setLoc(location.pathname + location.search);
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  return loc;
}

export function A({ href, className, children, title }: { href: string; className?: string; children: ReactNode; title?: string }) {
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(href);
  };
  return (
    <a href={href} onClick={onClick} className={className} title={title}>
      {children}
    </a>
  );
}

// ---------- Data ----------

class Unauthorized extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Unauthorized(data.error);
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

let onUnauthorized = () => {};

/** Loads an admin view; re-run with reload(). */
export function useAdmin<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    request<T>(path)
      .then(setData)
      .catch((e) => (e instanceof Unauthorized ? onUnauthorized() : setError(e.message)));
  }, [path]);
  useEffect(load, [load]);
  return { data, error, reload: load };
}

/** Runs an admin action (POST /api/admin/<action>). */
export async function act(action: string, body: Record<string, unknown> = {}) {
  try {
    return await request<Record<string, unknown>>(`/api/admin/${action}`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) {
    if (e instanceof Unauthorized) onUnauthorized();
    alert((e as Error).message);
    throw e;
  }
}

// ---------- Shell ----------

const NAV: [string, string][] = [
  ['/admin', 'Overview'],
  ['/admin/events', 'Events'],
  ['/admin/storage', 'Storage'],
  ['/admin/rooms', 'Chests'],
  ['/admin/moderation', 'Moderation'],
  ['/admin/errors', 'Errors'],
  ['/admin/settings', 'Settings'],
  ['/admin/audit', 'Audit log'],
];

export default function AdminApp() {
  const loc = useLocation();
  const [authed, setAuthed] = useState<boolean | null>(null);
  onUnauthorized = () => setAuthed(false);

  useEffect(() => {
    document.title = 'Admin · EnderChest';
    request('/api/admin/me')
      .then(() => setAuthed(true))
      .catch(() => setAuthed(false));
  }, []);

  if (authed === null) return null;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const [path, qs] = loc.split('?');
  const params = new URLSearchParams(qs);
  const roomId = path.match(/^\/admin\/rooms\/([0-9a-f-]{36})$/)?.[1];
  const page = roomId ? (
    <RoomDetail id={roomId} />
  ) : (
    {
      '/admin': <Overview params={params} />,
      '/admin/events': <Events params={params} />,
      '/admin/storage': <Storage />,
      '/admin/rooms': <Rooms params={params} />,
      '/admin/moderation': <Moderation params={params} />,
      '/admin/errors': <Errors />,
      '/admin/settings': <SettingsPage />,
      '/admin/audit': <Audit />,
    }[path.replace(/\/$/, '') || '/admin'] ?? <p className="font-mono text-sm text-slate-400">Page not found.</p>
  );

  return (
    <div className="mx-auto flex min-h-dvh max-w-7xl flex-col gap-6 px-4 py-6 lg:flex-row">
      <aside className="lg:w-52 lg:shrink-0">
        <div className="panel sticky top-6 rounded-xl p-3">
          <a href="/" className="mb-3 flex items-center gap-2 px-2">
            <ChestLogo size={22} />
            <span className="font-pixel text-sm text-white">Admin</span>
          </a>
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            {NAV.map(([href, label]) => (
              <A
                key={href}
                href={href}
                className={`shrink-0 rounded-md px-2.5 py-1.5 font-mono text-[13px] hover:bg-white/5 hover:text-white ${
                  (href === '/admin' ? path === '/admin' : path.startsWith(href)) ? 'bg-white/5 text-white' : 'text-slate-300'
                }`}
              >
                {label}
              </A>
            ))}
          </nav>
          <button
            className="mt-3 w-full rounded-md border-t border-white/5 px-2.5 py-1.5 pt-3 text-left font-mono text-[13px] text-slate-400 hover:text-white"
            onClick={() => request('/api/admin/logout', { method: 'POST' }).finally(() => setAuthed(false))}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">{page}</main>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
      onDone();
    } catch (err) {
      setError((err as Error).message || 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <form onSubmit={submit} className="panel flex w-full max-w-sm flex-col gap-4 rounded-xl p-6">
        <h1 className="font-pixel text-xl text-white">Admin panel</h1>
        <label className="label" htmlFor="admin-password">
          Password
        </label>
        <input id="admin-password" type="password" className="field" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && (
          <p className="text-xs text-red-300" role="alert">
            {error}
          </p>
        )}
        <button className="btn-primary py-2.5" disabled={busy || !password}>
          Sign in
        </button>
      </form>
    </main>
  );
}
