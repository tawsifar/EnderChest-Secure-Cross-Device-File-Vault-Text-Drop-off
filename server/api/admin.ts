import { audit, requireAdmin } from '@server/lib/admin';
import { runCleanup } from '@server/lib/cleanup';
import { db, must } from '@server/lib/db';
import { ApiError, api, isUuid, ok, readJson } from '@server/lib/http';
import { broadcast } from '@server/lib/realtime';
import { destroyRoom } from '@server/lib/room';
import { DEFAULT_SETTINGS, clearSettingsCache, getSettings, type Settings } from '@server/lib/settings';
import { driveQuota } from '@server/lib/storage';

type Ctx = { params: Promise<{ view: string }> };

const EVENT_TYPES = [
  'visit', 'room_create', 'room_open', 'room_open_failed', 'room_join', 'room_leave', 'room_delete', 'room_update', 'link_create',
  'link_revoke', 'device_remove', 'file_upload', 'file_download', 'file_delete', 'file_restore', 'snippet_save', 'snippet_delete',
  'snippet_reveal', 'message_send', 'report', 'account_save',
];
const SORTS = { active: 'last_active_at', created: 'created_at', size: 'bytes', files: 'files', devices: 'devices', expires: 'expires_at' } as const;
const UUIDish = /^[0-9a-f-]{36}$/;

const rpc = async <T,>(fn: string, args?: Record<string, unknown>) => must(await db().rpc(fn, args)) as T;

export const GET = api<Ctx>(async (req, { params }) => {
  const { view } = await params;
  requireAdmin(req);
  const q = new URL(req.url).searchParams;

  switch (view) {
    case 'me':
      return ok({ ok: true });

    case 'overview': {
      const days = [7, 30, 90].includes(Number(q.get('days'))) ? Number(q.get('days')) : 30;
      const top = (d: string) => rpc('admin_top', { p_days: days, p_dimension: d });
      const [kpis, daily, region, device, browser, referrer, settings] = await Promise.all([
        rpc('admin_kpis'),
        rpc('admin_daily', { p_days: days }),
        top('region'),
        top('device'),
        top('browser'),
        top('referrer'),
        getSettings(),
      ]);
      return ok({ days, kpis, daily, top: { region, device, browser, referrer }, settings });
    }

    case 'events': {
      const page = Math.max(0, Number(q.get('page')) || 0);
      let query = db()
        .from('events')
        .select('id, at, type, room_id, actor, visitor_id, ip_hash, country, city, device, os, browser, referrer, bytes')
        .order('at', { ascending: false })
        .range(page * 100, page * 100 + 99);
      const type = q.get('type');
      if (type && EVENT_TYPES.includes(type)) query = query.eq('type', type);
      if (UUIDish.test(q.get('visitor') ?? '')) query = query.eq('visitor_id', q.get('visitor')!);
      if (UUIDish.test(q.get('room') ?? '')) query = query.eq('room_id', q.get('room')!);
      return ok({ events: must(await query), page, types: EVENT_TYPES });
    }

    case 'storage': {
      const [storage, kpis, settings, drive] = await Promise.all([rpc('admin_storage'), rpc('admin_kpis'), getSettings(), driveQuota()]);
      return ok({ storage, kpis, settings, drive });
    }

    case 'rooms': {
      const sort = (q.get('sort') ?? 'active') in SORTS ? (q.get('sort') as keyof typeof SORTS) : 'active';
      const page = Math.max(0, Number(q.get('page')) || 0);
      let query = db()
        .from('room_stats')
        .select('*', { count: 'exact' })
        .order(SORTS[sort], { ascending: sort === 'expires' })
        .range(page * 50, page * 50 + 49);
      const id = (q.get('q') ?? '').trim().toLowerCase();
      if (UUIDish.test(id)) query = query.eq('id', id);
      if (q.get('filter') === 'frozen') query = query.not('frozen_at', 'is', null);
      if (q.get('filter') === 'encrypted') query = query.eq('encrypted', true);
      const res = await query;
      return ok({ rooms: must(res), count: res.count ?? 0, sort, page });
    }

    case 'room': {
      const id = q.get('id');
      if (!isUuid(id)) throw new ApiError(400, 'Invalid chest.');
      const [room, files, sessions, events, reports] = await Promise.all([
        db().from('room_stats').select('*').eq('id', id).maybeSingle().then(must),
        db().from('files').select('id, name, mime, size, status, uploader_label, downloads, max_downloads, expires_at, deleted_at, created_at').eq('room_id', id).order('created_at', { ascending: false }).limit(500).then(must),
        db().from('sessions').select('id, label, device, country, role, public_mode, visitor_id, created_at, last_seen_at, revoked_at').eq('room_id', id).order('last_seen_at', { ascending: false }).limit(200).then(must),
        db().from('events').select('id, at, type, actor, country, device, browser').eq('room_id', id).order('at', { ascending: false }).limit(50).then(must),
        db().from('reports').select('id, reason, details, status, created_at').eq('room_id', id).order('created_at', { ascending: false }).then(must),
      ]);
      if (!room) throw new ApiError(404, 'Chest not found.');
      return ok({ room, files, sessions, events, reports });
    }

    case 'moderation': {
      let reports = db().from('reports').select('*').order('created_at', { ascending: false }).limit(200);
      if (q.get('all') !== '1') reports = reports.eq('status', 'open');
      const [r, blocks] = await Promise.all([reports.then(must), db().from('blocks').select('*').order('created_at', { ascending: false }).then(must)]);
      return ok({ reports: r, blocks });
    }

    case 'errors':
      return ok({ errors: must(await db().from('app_errors').select('*').order('at', { ascending: false }).limit(200)) });

    case 'audit':
      return ok({ audit: must(await db().from('admin_audit').select('*').order('at', { ascending: false }).limit(300)) });

    case 'settings':
      return ok({ settings: await getSettings(true) });
  }
  throw new ApiError(404, 'Unknown admin view.');
});

export const POST = api<Ctx>(async (req, { params }) => {
  const { view: action } = await params;
  requireAdmin(req);
  const b = await readJson(req);
  const uuid = (v: unknown) => {
    if (!isUuid(v)) throw new ApiError(400, 'Invalid id.');
    return v;
  };
  const intId = (v: unknown) => {
    if (!Number.isInteger(v)) throw new ApiError(400, 'Invalid id.');
    return v as number;
  };

  switch (action) {
    case 'freeze': {
      const id = uuid(b.id);
      const freeze = b.freeze === true;
      must(await db().from('rooms').update({ frozen_at: freeze ? new Date().toISOString() : null }).eq('id', id));
      await audit(req, freeze ? 'room_freeze' : 'room_unfreeze', id);
      broadcast(id, 'room');
      return ok();
    }
    case 'delete-room': {
      const id = uuid(b.id);
      await destroyRoom(id);
      await audit(req, 'room_delete', id);
      broadcast(id, 'deleted');
      return ok();
    }
    case 'sign-out-room': {
      const id = uuid(b.id);
      must(await db().from('sessions').update({ revoked_at: new Date().toISOString() }).eq('room_id', id).is('revoked_at', null));
      await audit(req, 'room_sign_out_all', id);
      broadcast(id, 'revoked');
      return ok();
    }
    case 'quota': {
      const id = uuid(b.id);
      const mb = b.quotaMb === null || b.quotaMb === '' ? null : Number(b.quotaMb);
      if (mb !== null && (!Number.isFinite(mb) || mb < 1 || mb > 1_000_000)) throw new ApiError(400, 'Invalid quota.');
      must(await db().from('rooms').update({ quota_bytes: mb === null ? null : Math.round(mb) * 1024 * 1024 }).eq('id', id));
      await audit(req, 'room_quota', id, { quota_mb: mb ?? 'default' });
      return ok();
    }
    case 'delete-file': {
      const id = uuid(b.id);
      const roomId = uuid(b.roomId);
      // Purge right away; the cleanup job removes the stored parts.
      const now = new Date().toISOString();
      must(await db().from('files').update({ deleted_at: now, purge_at: now }).eq('id', id).eq('room_id', roomId));
      await audit(req, 'file_delete', id, { roomId });
      broadcast(roomId, 'files');
      return ok();
    }
    case 'resolve-report': {
      const id = intId(b.id);
      must(await db().from('reports').update({ status: 'resolved' }).eq('id', id));
      await audit(req, 'report_resolve', String(id));
      return ok();
    }
    case 'block': {
      const kind = b.kind === 'ip' ? 'ip' : 'visitor';
      const value = String(b.value ?? '').trim().toLowerCase();
      if (!/^[0-9a-f-]{16,64}$/.test(value)) throw new ApiError(400, 'Invalid value.');
      const reason = String(b.reason ?? '').slice(0, 200) || null;
      must(await db().from('blocks').upsert({ kind, value, reason }, { onConflict: 'kind,value' }));
      await audit(req, 'block_add', `${kind}:${value}`, { reason });
      return ok();
    }
    case 'unblock': {
      const id = intId(b.id);
      must(await db().from('blocks').delete().eq('id', id));
      await audit(req, 'block_remove', String(id));
      return ok();
    }
    case 'settings': {
      const next: Partial<Settings> = {};
      for (const [key, def] of Object.entries(DEFAULT_SETTINGS) as [keyof Settings, Settings[keyof Settings]][]) {
        const raw = (b.settings as Record<string, unknown> | undefined)?.[key];
        if (raw === undefined) continue;
        if (typeof def === 'boolean') Object.assign(next, { [key]: raw === true });
        else if (typeof def === 'number') {
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new ApiError(400, `Invalid value for ${key}.`);
          Object.assign(next, { [key]: n });
        } else Object.assign(next, { [key]: String(raw).slice(0, 500) });
      }
      const rows = Object.entries(next).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
      if (rows.length) must(await db().from('settings').upsert(rows, { onConflict: 'key' }));
      clearSettingsCache();
      await audit(req, 'settings_update', null, next);
      return ok();
    }
    case 'cleanup': {
      const result = await runCleanup();
      await audit(req, 'cleanup_run', null, result);
      return ok(result);
    }
  }
  throw new ApiError(404, 'Unknown admin action.');
});
