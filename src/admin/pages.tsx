import { useState, type FormEvent, type ReactNode } from 'react';
import { BarChart, BarList, SERIES, StatTile, bytes } from '@/components/admin/charts';
import { A, act, navigate, useAdmin } from './AdminApp';

type Row = Record<string, any>; // admin API rows are plain JSON
const dt = (s: string) => new Date(s).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
const d = (s: string) => new Date(s).toLocaleDateString('en-GB');
const day = (s: string) => new Date(s).toLocaleDateString('en', { month: 'short', day: 'numeric' });

function Page({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-pixel text-2xl text-white">{title}</h1>
        {extra}
      </div>
      {children}
    </div>
  );
}

function Loading<T>({ q, children }: { q: { data: T | null; error: string }; children: (d: T) => ReactNode }) {
  if (q.error) return <p className="font-mono text-sm text-red-300">{q.error}</p>;
  if (!q.data) return <p className="font-mono text-sm text-slate-500">Loading…</p>;
  return <>{children(q.data)}</>;
}

function Table({ head, rows, empty = 'Nothing yet.' }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    <div className="panel overflow-x-auto rounded-lg">
      <table className="w-full font-mono text-xs">
        <thead className="text-left text-slate-400">
          <tr className="border-b border-white/5">{head.map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-white/5 text-slate-300 last:border-0">
              {r.map((c, j) => <td key={j} className="px-3 py-1.5 whitespace-nowrap">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="p-6 text-center font-mono text-xs text-slate-500">{empty}</p>}
    </div>
  );
}

const btn = 'btn-ghost px-3 py-1.5 text-xs';

export function Overview({ params }: { params: URLSearchParams }) {
  const days = Number(params.get('days')) || 30;
  const q = useAdmin<Row>(`/api/admin/overview?days=${days}`);
  return (
    <Page
      title="Overview"
      extra={
        <div className="flex gap-2">
          {[7, 30, 90].map((n) => <A key={n} href={`/admin?days=${n}`} className={n === days ? 'btn-primary px-3 py-1.5 text-xs' : btn}>{n} days</A>)}
          <button className={btn} onClick={() => act('cleanup').then((r) => alert(`Cleanup done: ${JSON.stringify(r)}`))}>Run cleanup</button>
        </div>
      }
    >
      <Loading q={q}>
        {({ kpis: k, daily, top, settings }) => {
          const s = (key: string) => daily.map((r: Row) => ({ label: day(r.day), value: Number(r[key]) }));
          const rows = (r: Row[]) => r.map((x) => ({ label: x.value, value: Number(x.visitors), sub: `${x.events} events` }));
          return (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <StatTile label="Visitors today" value={k.visitors_1d} hint={`${k.visitors_7d} this week · ${k.visitors_30d} this month`} />
                <StatTile label="Devices online" value={k.devices_online} hint="last 2 minutes" />
                <StatTile label="Chests" value={k.rooms_total} hint={`${k.rooms_active_7d} active this week`} />
                <StatTile label="Files" value={k.files_total} />
                <StatTile label="Storage used" value={bytes(k.bytes_stored)} hint={`${bytes(k.bytes_trash)} in trash · ${settings.storage_quota_gb} GB plan`} />
                <StatTile label="Accounts" value={k.accounts} />
                <StatTile label="Open reports" value={k.open_reports} />
                <StatTile label="Errors (24h)" value={k.errors_24h} />
              </div>
              <div className="grid gap-4 xl:grid-cols-2">
                <BarChart title="Unique visitors per day" data={s('visitors')} />
                <BarChart title="Chests created per day" data={s('rooms_created')} color={SERIES.violet} />
                <BarChart title="Uploads per day" data={s('uploads')} />
                <BarChart title="Data uploaded per day" data={s('bytes_up')} format={bytes} color={SERIES.violet} />
                <BarChart title="Downloads per day" data={s('downloads')} />
                <BarChart title="Data downloaded per day" data={s('bytes_down')} format={bytes} color={SERIES.violet} />
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <BarList title="Locations (time zone)" rows={rows(top.region)} />
                <BarList title="Device types" rows={rows(top.device)} />
                <BarList title="Browsers" rows={rows(top.browser)} />
                <BarList title="Referrers" rows={rows(top.referrer)} />
              </div>
            </>
          );
        }}
      </Loading>
    </Page>
  );
}

export function Events({ params }: { params: URLSearchParams }) {
  const q = useAdmin<Row>(`/api/admin/events?${params}`);
  const page = Number(params.get('page')) || 0;
  const go = (extra: Record<string, string | number>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(extra)) v === '' ? p.delete(k) : p.set(k, String(v));
    navigate(`/admin/events?${p}`);
  };
  const filter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    go({ type: String(f.get('type')), visitor: String(f.get('visitor')).trim(), room: String(f.get('room')).trim(), page: '' });
  };
  return (
    <Page title="Events" extra={<a className={btn} href={`/api/admin/export?days=30${params.get('type') ? `&type=${params.get('type')}` : ''}`}>Export CSV (30 days)</a>}>
      <Loading q={q}>
        {({ events, types }) => (
          <>
            <form onSubmit={filter} className="flex flex-wrap items-end gap-2">
              <select name="type" defaultValue={params.get('type') ?? ''} className="field w-auto py-2 text-xs">
                <option value="">All types</option>
                {types.map((t: string) => <option key={t}>{t}</option>)}
              </select>
              <input name="visitor" placeholder="Visitor ID" defaultValue={params.get('visitor') ?? ''} className="field w-64 py-2 text-xs" />
              <input name="room" placeholder="Chest ID" defaultValue={params.get('room') ?? ''} className="field w-64 py-2 text-xs" />
              <button className="btn-primary py-2 text-xs">Filter</button>
            </form>
            <Table
              head={['When', 'Event', 'Who', 'Where', 'Device', 'Chest', 'Size']}
              empty="No events."
              rows={events.map((e: Row) => [
                dt(e.at),
                e.type,
                <span key="w">
                  {e.actor && <span className="mr-1 text-white">{e.actor}</span>}
                  {e.visitor_id && <button className="text-teal-300 hover:underline" onClick={() => go({ visitor: e.visitor_id, page: '' })}>{e.visitor_id.slice(0, 8)}</button>}
                  {e.ip_hash && <span className="ml-1 text-slate-500" title={`IP hash: ${e.ip_hash}`}>ip:{e.ip_hash.slice(0, 6)}</span>}
                </span>,
                [e.city, e.country].filter(Boolean).join(', ') || '—',
                [e.device, e.os, e.browser].filter(Boolean).join(' · '),
                e.room_id ? <A key="r" href={`/admin/rooms/${e.room_id}`} className="text-teal-300 hover:underline">{e.room_id.slice(0, 8)}</A> : '—',
                e.bytes ? bytes(e.bytes) : '',
              ])}
            />
            <div className="flex justify-between">
              {page > 0 ? <button className={btn} onClick={() => go({ page: page - 1 })}>← Newer</button> : <span />}
              {events.length === 100 && <button className={btn} onClick={() => go({ page: page + 1 })}>Older →</button>}
            </div>
          </>
        )}
      </Loading>
    </Page>
  );
}

export function Storage() {
  const q = useAdmin<Row>('/api/admin/storage');
  return (
    <Page title="Storage">
      <Loading q={q}>
        {({ storage: s, kpis: k, settings, drive }) => {
          const limit = drive?.limit ?? settings.storage_quota_gb * 1024 ** 3;
          const used = drive?.usage ?? k.bytes_stored;
          const pct = Math.min(100, (used / limit) * 100);
          return (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <StatTile label="EnderChest files" value={bytes(k.bytes_stored)} hint={`${k.files_total} files`} />
                <StatTile label="In trash" value={bytes(k.bytes_trash)} hint={`purged after ${settings.trash_hours}h`} />
                <StatTile label="Google Drive used" value={drive ? bytes(drive.usage) : '—'} hint={drive?.limit ? `of ${bytes(drive.limit)}` : 'unlimited or unavailable'} />
                <StatTile label="Per-chest quota" value={`${settings.room_quota_mb} MB`} hint={`max ${settings.max_file_mb} MB per file`} />
              </div>
              <div className="panel rounded-lg p-4">
                <div className="mb-2 flex justify-between font-mono text-xs text-slate-400"><span>{drive ? 'Drive usage' : 'Plan usage'}</span><span>{pct.toFixed(1)}%</span></div>
                <div className="h-2.5 rounded-full bg-white/5"><div className={`h-full rounded-full ${pct > 85 ? 'bg-red-500' : pct > 65 ? 'bg-amber-500' : 'bg-teal-600'}`} style={{ width: `${pct}%` }} /></div>
              </div>
              <BarChart title="Data uploaded per day (30 days)" data={s.growth.map((g: Row) => ({ label: day(g.day), value: Number(g.bytes_in) }))} format={bytes} />
              <div className="grid gap-4 md:grid-cols-2">
                <BarList title="By file type" format={bytes} rows={s.by_type.map((t: Row) => ({ label: t.label, value: Number(t.bytes), sub: `${t.files} files` }))} />
                <BarList title="Largest chests" format={bytes} rows={s.top_rooms.map((r: Row) => ({ label: r.room_id.slice(0, 8), value: Number(r.bytes), sub: `${r.files} files` }))} />
              </div>
              <Table
                head={['Biggest files', 'Type', 'Size', 'Chest', 'Uploaded', '']}
                rows={s.biggest_files.map((f: Row) => [
                  <span key="n" className="text-white">{f.name}</span>,
                  f.mime ?? '—',
                  bytes(Number(f.size)),
                  <A key="r" href={`/admin/rooms/${f.room_id}`} className="text-teal-300 hover:underline">{f.room_id.slice(0, 8)}</A>,
                  d(f.created_at),
                  <button key="x" className="text-red-300 hover:underline" onClick={() => act('delete-file', { id: f.id, roomId: f.room_id }).then(q.reload)}>Delete</button>,
                ])}
              />
            </>
          );
        }}
      </Loading>
    </Page>
  );
}

export function Rooms({ params }: { params: URLSearchParams }) {
  const q = useAdmin<Row>(`/api/admin/rooms?${params}`);
  const set = (k: string, v: string | number) => {
    const p = new URLSearchParams(params);
    p.set(k, String(v));
    if (k !== 'page') p.delete('page');
    navigate(`/admin/rooms?${p}`);
  };
  return (
    <Page title="Chests">
      <Loading q={q}>
        {({ rooms, count, sort, page }) => (
          <>
            <div className="flex flex-wrap gap-2 font-mono text-xs text-slate-400">
              {count} chests · sort:
              {['active', 'created', 'size', 'files', 'devices', 'expires'].map((s) => (
                <button key={s} className={s === sort ? 'text-teal-300' : 'hover:text-white'} onClick={() => set('sort', s)}>{s}</button>
              ))}
              · show:
              {['', 'frozen', 'encrypted'].map((f) => (
                <button key={f} className={(params.get('filter') ?? '') === f ? 'text-teal-300' : 'hover:text-white'} onClick={() => set('filter', f)}>{f || 'all'}</button>
              ))}
            </div>
            <Table
              head={['Chest', 'Created', 'Last active', 'Expires', 'Files', 'Size', 'Devices', 'Flags']}
              empty="No chests."
              rows={rooms.map((r: Row) => [
                <A key="i" href={`/admin/rooms/${r.id}`} className="text-teal-300 hover:underline">{r.id.slice(0, 8)}</A>,
                d(r.created_at), dt(r.last_active_at), d(r.expires_at), r.files, bytes(Number(r.bytes)), r.devices,
                [r.frozen_at && 'frozen', r.encrypted && 'E2E', r.has_password && 'password'].filter(Boolean).join(' · '),
              ])}
            />
            <div className="flex justify-between">
              {page > 0 ? <button className={btn} onClick={() => set('page', page - 1)}>← Previous</button> : <span />}
              {rooms.length === 50 && <button className={btn} onClick={() => set('page', page + 1)}>Next →</button>}
            </div>
          </>
        )}
      </Loading>
    </Page>
  );
}

export function RoomDetail({ id }: { id: string }) {
  const q = useAdmin<Row>(`/api/admin/room?id=${id}`);
  const run = (action: string, body: Row = {}) => act(action, { id, ...body }).then(q.reload);
  return (
    <Page title={`Chest ${id.slice(0, 8)}`} extra={<A href="/admin/rooms" className={btn}>← Chests</A>}>
      <Loading q={q}>
        {({ room: r, files, sessions, events, reports }) => (
          <>
            <div className="flex flex-wrap gap-2">
              <button className={btn} onClick={() => run('freeze', { freeze: !r.frozen_at })}>{r.frozen_at ? 'Unfreeze' : 'Freeze'}</button>
              <button className={btn} onClick={() => run('sign-out-room')}>Sign out all devices</button>
              <button className={btn} onClick={() => { const mb = prompt('Quota in MB (empty = default)', r.quota_bytes ? String(Math.round(r.quota_bytes / 1048576)) : ''); if (mb !== null) run('quota', { quotaMb: mb.trim() || null }); }}>Set quota</button>
              <button className="btn-danger px-3 py-1.5 text-xs" onClick={() => confirm('Delete this chest and all its files?') && act('delete-room', { id }).then(() => navigate('/admin/rooms'))}>Delete chest</button>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatTile label="Files" value={r.files} hint={bytes(Number(r.bytes))} />
              <StatTile label="Active devices" value={r.devices} />
              <StatTile label="Created" value={d(r.created_at)} />
              <StatTile label="Expires" value={d(r.expires_at)} hint={[r.frozen_at && 'frozen', r.encrypted && 'encrypted', r.has_password && 'password'].filter(Boolean).join(' · ')} />
            </div>
            {reports.length > 0 && <Table head={['Report', 'Details', 'Status']} rows={reports.map((x: Row) => [x.reason, x.details ?? '', x.status])} />}
            <Table
              head={['File', 'Size', 'By', 'Downloads', 'Status', 'Uploaded', '']}
              empty="No files."
              rows={files.map((f: Row) => [
                <span key="n" className="text-white">{r.encrypted ? '(encrypted name)' : f.name}</span>,
                bytes(Number(f.size)), f.uploader_label, `${f.downloads}${f.max_downloads ? ` / ${f.max_downloads}` : ''}`,
                f.status === 'pending' ? 'uploading' : f.deleted_at ? 'trash' : f.expires_at ? 'expires' : '',
                dt(f.created_at),
                <button key="x" className="text-red-300 hover:underline" onClick={() => act('delete-file', { id: f.id, roomId: id }).then(q.reload)}>Delete</button>,
              ])}
            />
            <div className="grid gap-4 xl:grid-cols-2">
              <Table head={['Device', 'Role', 'Where', 'Visitor', 'Last seen']} rows={sessions.map((s: Row) => [
                s.label, `${s.role}${s.public_mode ? ' · public' : ''}`, [s.device, s.country].filter(Boolean).join(' · '),
                s.visitor_id ? <A key="v" href={`/admin/events?visitor=${s.visitor_id}`} className="text-teal-300 hover:underline">{s.visitor_id.slice(0, 8)}</A> : '',
                s.revoked_at ? 'signed out' : dt(s.last_seen_at),
              ])} />
              <Table head={['When', 'Event', 'Who', 'Device']} rows={events.map((e: Row) => [dt(e.at), e.type, e.actor, [e.device, e.browser, e.country].filter(Boolean).join(' · ')])} />
            </div>
          </>
        )}
      </Loading>
    </Page>
  );
}

export function Moderation({ params }: { params: URLSearchParams }) {
  const all = params.get('all') === '1';
  const q = useAdmin<Row>(`/api/admin/moderation${all ? '?all=1' : ''}`);
  const block = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    act('block', { kind: f.get('kind'), value: f.get('value'), reason: f.get('reason') }).then(q.reload);
  };
  return (
    <Page title="Moderation" extra={<A href={all ? '/admin/moderation' : '/admin/moderation?all=1'} className={btn}>{all ? 'Open reports only' : 'All reports'}</A>}>
      <Loading q={q}>
        {({ reports, blocks }) => (
          <>
            <Table
              head={['When', 'Reason', 'Details', 'Chest', 'Status', '']}
              empty="Nothing to review."
              rows={reports.map((r: Row) => [
                dt(r.created_at), r.reason, <span key="d" className="whitespace-normal">{r.details}</span>,
                r.room_id ? <A key="c" href={`/admin/rooms/${r.room_id}`} className="text-teal-300 hover:underline">{r.room_id.slice(0, 8)}</A> : '',
                r.status,
                <span key="a" className="flex gap-2">
                  {r.room_id && <button className="hover:text-white" onClick={() => act('freeze', { id: r.room_id, freeze: true }).then(q.reload)}>Freeze chest</button>}
                  {r.status === 'open' && <button className="text-teal-300" onClick={() => act('resolve-report', { id: r.id }).then(q.reload)}>Resolve</button>}
                </span>,
              ])}
            />
            <form onSubmit={block} className="panel flex flex-wrap items-end gap-2 rounded-lg p-4">
              <select name="kind" className="field w-auto py-2 text-xs"><option value="visitor">Visitor ID</option><option value="ip">IP hash</option></select>
              <input name="value" required placeholder="Value (from Events)" className="field w-72 py-2 text-xs" />
              <input name="reason" placeholder="Reason" className="field w-48 py-2 text-xs" />
              <button className="btn-danger py-2 text-xs">Block</button>
            </form>
            <Table head={['Blocked', 'Value', 'Reason', '']} empty="No blocks." rows={blocks.map((b: Row) => [
              b.kind, b.value, b.reason ?? '', <button key="u" className="text-teal-300" onClick={() => act('unblock', { id: b.id }).then(q.reload)}>Unblock</button>,
            ])} />
          </>
        )}
      </Loading>
    </Page>
  );
}

export function Errors() {
  const q = useAdmin<Row>('/api/admin/errors');
  return (
    <Page title="Errors">
      <Loading q={q}>
        {({ errors }) => (
          <ul className="flex flex-col gap-2">
            {!errors.length && <p className="panel rounded-lg p-6 text-center font-mono text-xs text-slate-500">No errors. Nice.</p>}
            {errors.map((e: Row) => (
              <li key={e.id} className="panel rounded-lg p-3 font-mono text-xs">
                <details>
                  <summary className="cursor-pointer"><span className={e.source === 'server' ? 'text-red-300' : 'text-amber-300'}>[{e.source}]</span> <span className="text-white">{e.message}</span> <span className="text-slate-500">{dt(e.at)} {e.url}</span></summary>
                  {e.stack && <pre className="slot mt-2 overflow-auto rounded p-2 whitespace-pre-wrap text-slate-400">{e.stack}</pre>}
                </details>
              </li>
            ))}
          </ul>
        )}
      </Loading>
    </Page>
  );
}

const FIELDS: [string, string, string][] = [
  ['uploads_enabled', 'Uploads enabled', 'Turn off to pause all uploads.'],
  ['max_file_mb', 'Max file size (MB)', 'Per file.'],
  ['room_quota_mb', 'Default chest quota (MB)', 'Total storage per chest, including trash.'],
  ['default_room_ttl_days', 'Default idle expiry (days)', 'Pre-selected when creating a chest.'],
  ['max_room_ttl_days', 'Longest idle expiry (days)', 'Upper limit users can pick (max 365).'],
  ['trash_hours', 'Trash retention (hours)', 'How long deleted files can be restored.'],
  ['event_retention_days', 'Analytics retention (days)', 'Older events are deleted by cleanup.'],
  ['storage_quota_gb', 'Storage plan size (GB)', 'Used for the meter when Drive quota is unavailable.'],
  ['announcement', 'Announcement banner', 'Shown in every chest. Empty for none.'],
];

export function SettingsPage() {
  const q = useAdmin<Row>('/api/admin/settings');
  const save = (e: FormEvent<HTMLFormElement>, current: Row) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const settings: Row = {};
    for (const [key] of FIELDS) settings[key] = typeof current[key] === 'boolean' ? f.get(key) === 'on' : typeof current[key] === 'number' ? Number(f.get(key)) : String(f.get(key) ?? '');
    act('settings', { settings }).then(() => (alert('Saved.'), q.reload()));
  };
  return (
    <Page title="Settings">
      <Loading q={q}>
        {({ settings: s }) => (
          <form onSubmit={(e) => save(e, s)} className="panel flex flex-col rounded-lg p-4">
            {FIELDS.map(([key, label, hint]) => (
              <label key={key} className="flex flex-col gap-2 border-b border-white/5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span><span className="block font-mono text-sm text-white">{label}</span><span className="text-xs text-slate-400">{hint}</span></span>
                {typeof s[key] === 'boolean' ? <input type="checkbox" name={key} defaultChecked={s[key]} className="h-5 w-5 accent-teal-500" />
                  : typeof s[key] === 'number' ? <input type="number" name={key} defaultValue={s[key]} min={0} className="field w-36 py-2 text-xs" required />
                  : <input name={key} defaultValue={s[key]} maxLength={500} className="field w-full py-2 text-xs sm:w-96" />}
              </label>
            ))}
            <div className="pt-4"><button className="btn-primary">Save settings</button></div>
          </form>
        )}
      </Loading>
    </Page>
  );
}

export function Audit() {
  const q = useAdmin<Row>('/api/admin/audit');
  return (
    <Page title="Audit log">
      <Loading q={q}>
        {({ audit }) => <Table head={['When', 'Action', 'Target', 'Details']} empty="No admin activity yet." rows={audit.map((r: Row) => [dt(r.at), r.action, r.target ?? '', r.meta ? JSON.stringify(r.meta).slice(0, 120) : ''])} />}
      </Loading>
    </Page>
  );
}
