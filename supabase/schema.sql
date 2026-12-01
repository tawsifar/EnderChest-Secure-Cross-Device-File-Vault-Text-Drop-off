-- =====================================================================
-- EnderChest — Supabase schema (files are stored in Google Drive)
-- Run once in the Supabase SQL editor (safe to re-run).
-- The browser never talks to these tables: every query goes through the
-- Next.js API with the secret key. RLS is on with no policies, and the
-- anon/authenticated roles have their grants revoked at the bottom.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Rooms ("chests") ----------
create table if not exists rooms (
  id             uuid primary key default gen_random_uuid(),
  code_hash      text not null unique,            -- HMAC of the normalized room code
  password_hash  text,                            -- optional scrypt hash
  encrypted      boolean not null default false,  -- end-to-end encrypted chest
  kdf_salt       text,                            -- public salt for client key derivation
  ttl_days       int not null default 7 check (ttl_days between 1 and 365),
  quota_bytes    bigint,                          -- null = global default
  frozen_at      timestamptz,                     -- locked by admin
  created_at     timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at     timestamptz not null,
  created_visitor text
);
create index if not exists rooms_expires_at_idx on rooms (expires_at);
create index if not exists rooms_last_active_idx on rooms (last_active_at desc);

-- ---------- Device sessions ----------
create table if not exists sessions (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references rooms (id) on delete cascade,
  token_hash   text not null unique,
  role         text not null check (role in ('owner', 'editor', 'viewer', 'uploader')),
  label        text not null,
  device       text,
  country      text,
  visitor_id   text,
  account_id   uuid,
  public_mode  boolean not null default false,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz
);
create index if not exists sessions_room_idx on sessions (room_id);
create index if not exists sessions_expires_idx on sessions (expires_at);

-- ---------- PINs, one-time QR joins, share links, file-request links ----------
create table if not exists room_links (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references rooms (id) on delete cascade,
  kind        text not null check (kind in ('pin', 'link')),
  token_hash  text not null unique,
  role        text not null check (role in ('owner', 'editor', 'viewer', 'uploader')),
  label       text,
  max_uses    int,
  uses        int not null default 0,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  created_by  uuid references sessions (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists room_links_room_idx on room_links (room_id);
create index if not exists room_links_created_by_idx on room_links (created_by);

-- ---------- Files (stored as 8 MiB parts: <room>/<file>/<index>) ----------
create table if not exists files (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid not null references rooms (id) on delete cascade,
  name           text not null,                 -- ciphertext in encrypted chests
  mime           text,
  size           bigint not null check (size >= 0),
  parts          int not null check (parts >= 1),
  status         text not null default 'pending' check (status in ('pending', 'ready')),
  uploaded_by    uuid references sessions (id) on delete set null,
  uploader_label text,
  max_downloads  int,
  downloads      int not null default 0,
  expires_at     timestamptz,
  deleted_at     timestamptz,                   -- in trash
  purge_at       timestamptz,                   -- storage objects removed after this
  part_ids       text[],                        -- Google Drive file id of each part, in order
  created_at     timestamptz not null default now()
);
create index if not exists files_room_idx on files (room_id, created_at desc);
create index if not exists files_uploaded_by_idx on files (uploaded_by);
create index if not exists files_purge_idx on files (purge_at) where purge_at is not null;

-- ---------- Text snippets with version history ----------
create table if not exists snippets (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references rooms (id) on delete cascade,
  title        text not null default '',
  body         text not null default '',
  burn         boolean not null default false,  -- deleted after first reveal
  version      int not null default 1,
  created_by   uuid references sessions (id) on delete set null,
  author_label text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists snippets_room_idx on snippets (room_id, updated_at desc);
create index if not exists snippets_created_by_idx on snippets (created_by);

create table if not exists snippet_versions (
  id           bigint generated always as identity primary key,
  snippet_id   uuid not null references snippets (id) on delete cascade,
  version      int not null,
  title        text not null default '',
  body         text not null,
  author_label text,
  created_at   timestamptz not null default now()
);
create index if not exists snippet_versions_snippet_idx on snippet_versions (snippet_id, version desc);

-- ---------- Room chat ----------
create table if not exists messages (
  id           bigint generated always as identity primary key,
  room_id      uuid not null references rooms (id) on delete cascade,
  session_id   uuid references sessions (id) on delete set null,
  author_label text,
  body         text not null,
  created_at   timestamptz not null default now()
);
create index if not exists messages_room_idx on messages (room_id, id desc);
create index if not exists messages_session_idx on messages (session_id);

-- ---------- Web push subscriptions (payload-less pushes) ----------
create table if not exists push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references sessions (id) on delete cascade,
  room_id     uuid not null references rooms (id) on delete cascade,
  endpoint    text not null unique,
  created_at  timestamptz not null default now()
);
create index if not exists push_room_idx on push_subscriptions (room_id);
create index if not exists push_session_idx on push_subscriptions (session_id);

-- ---------- Optional accounts: chests saved to a Supabase Auth user ----------
create table if not exists account_rooms (
  account_id  uuid not null references auth.users (id) on delete cascade,
  room_id     uuid not null references rooms (id) on delete cascade,
  label       text not null default '',
  created_at  timestamptz not null default now(),
  primary key (account_id, room_id)
);
create index if not exists account_rooms_room_idx on account_rooms (room_id);

-- ---------- Analytics events (no FK: they outlive deleted rooms) ----------
create table if not exists events (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  type        text not null,
  room_id     uuid,
  session_id  uuid,
  file_id     uuid,
  actor       text,
  visitor_id  text,
  ip_hash     text,
  country     text,
  region      text,
  city        text,
  device      text,
  os          text,
  browser     text,
  referrer    text,
  bytes       bigint,
  meta        jsonb
);
create index if not exists events_at_idx on events (at desc);
create index if not exists events_room_idx on events (room_id, at desc);
create index if not exists events_type_idx on events (type, at desc);
create index if not exists events_visitor_idx on events (visitor_id, at desc);

-- ---------- Moderation ----------
create table if not exists reports (
  id          bigint generated always as identity primary key,
  room_id     uuid,
  reason      text not null,
  details     text,
  visitor_id  text,
  ip_hash     text,
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now()
);
create index if not exists reports_status_idx on reports (status, created_at desc);

create table if not exists blocks (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('visitor', 'ip')),
  value       text not null,
  reason      text,
  created_at  timestamptz not null default now(),
  unique (kind, value)
);

-- ---------- Admin ----------
create table if not exists settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);
insert into settings (key, value) values
  ('uploads_enabled', 'true'),
  ('max_file_mb', '500'),
  ('room_quota_mb', '1024'),
  ('default_room_ttl_days', '7'),
  ('max_room_ttl_days', '30'),
  ('trash_hours', '24'),
  ('event_retention_days', '90'),
  ('storage_quota_gb', '1'),
  ('announcement', '""')
on conflict (key) do nothing;

create table if not exists admin_audit (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  action   text not null,
  target   text,
  meta     jsonb,
  ip_hash  text
);
create index if not exists admin_audit_at_idx on admin_audit (at desc);

create table if not exists app_errors (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  source      text not null check (source in ('client', 'server')),
  message     text not null,
  stack       text,
  url         text,
  visitor_id  text
);
create index if not exists app_errors_at_idx on app_errors (at desc);

create table if not exists rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  count        int not null
);

-- ---------- Functions ----------

-- Atomic fixed-window rate limiter. Returns true while under the limit.
create or replace function hit_rate_limit(p_key text, p_window_seconds int, p_max int)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  c int;
begin
  insert into rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into c;
  return c <= p_max;
end;
$$;

-- Daily activity series for the admin dashboard.
create or replace function admin_daily(p_days int)
returns table (day date, visitors bigint, rooms_created bigint, opens bigint, uploads bigint, downloads bigint, bytes_up bigint, bytes_down bigint)
language sql stable
set search_path = public
as $$
  select d::date,
         count(distinct e.visitor_id),
         count(e.id) filter (where e.type = 'room_create'),
         count(e.id) filter (where e.type in ('room_open', 'room_join')),
         count(e.id) filter (where e.type = 'file_upload'),
         count(e.id) filter (where e.type = 'file_download'),
         coalesce(sum(e.bytes) filter (where e.type = 'file_upload'), 0)::bigint,
         coalesce(sum(e.bytes) filter (where e.type = 'file_download'), 0)::bigint
  from generate_series(current_date - (p_days - 1), current_date, interval '1 day') d
  left join events e on e.at >= d and e.at < d + interval '1 day'
  group by d
  order by d;
$$;

-- Headline numbers for the admin overview.
create or replace function admin_kpis()
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'visitors_1d',  (select count(distinct visitor_id) from events where at > now() - interval '1 day'),
    'visitors_7d',  (select count(distinct visitor_id) from events where at > now() - interval '7 days'),
    'visitors_30d', (select count(distinct visitor_id) from events where at > now() - interval '30 days'),
    'rooms_total',  (select count(*) from rooms),
    'rooms_active_7d', (select count(*) from rooms where last_active_at > now() - interval '7 days'),
    'files_total',  (select count(*) from files where status = 'ready' and deleted_at is null),
    'bytes_stored', (select coalesce(sum(size), 0) from files where status = 'ready'),
    'bytes_trash',  (select coalesce(sum(size), 0) from files where deleted_at is not null),
    'devices_online', (select count(*) from sessions where revoked_at is null and last_seen_at > now() - interval '2 minutes'),
    'accounts',     (select count(*) from auth.users),
    'open_reports', (select count(*) from reports where status = 'open'),
    'errors_24h',   (select count(*) from app_errors where at > now() - interval '1 day')
  );
$$;

-- Top values of one analytics dimension over the last p_days.
create or replace function admin_top(p_days int, p_dimension text, p_limit int default 8)
returns table (value text, visitors bigint, events bigint)
language plpgsql stable
set search_path = public
as $$
begin
  if p_dimension not in ('country', 'region', 'device', 'os', 'browser', 'referrer', 'type', 'city') then
    raise exception 'invalid dimension %', p_dimension;
  end if;
  return query execute format(
    'select coalesce(%1$I, ''Unknown'')::text, count(distinct visitor_id), count(*)
       from events where at > now() - make_interval(days => $1)
       group by 1 order by 3 desc limit $2', p_dimension)
  using p_days, p_limit;
end;
$$;

-- Storage breakdown for the admin storage page.
create or replace function admin_storage()
returns jsonb
language sql stable
set search_path = public
as $$
  select jsonb_build_object(
    'by_type', (
      select coalesce(jsonb_agg(t order by t.bytes desc), '[]') from (
        select case
                 when mime like 'image/%' then 'Images'
                 when mime like 'video/%' then 'Video'
                 when mime like 'audio/%' then 'Audio'
                 when mime = 'application/pdf' then 'PDF'
                 when mime like 'text/%' then 'Text'
                 when mime in ('application/zip', 'application/x-7z-compressed', 'application/x-rar-compressed') then 'Archives'
                 when mime is null or mime = 'application/octet-stream' then 'Other / encrypted'
                 else 'Documents & other'
               end as label,
               count(*) as files, sum(size) as bytes
        from files where status = 'ready' group by 1
      ) t),
    'top_rooms', (
      select coalesce(jsonb_agg(t), '[]') from (
        select room_id, count(*) as files, sum(size) as bytes
        from files where status = 'ready' group by room_id order by sum(size) desc limit 10
      ) t),
    'biggest_files', (
      select coalesce(jsonb_agg(t), '[]') from (
        select f.id, f.room_id, case when r.encrypted then '(encrypted)' else f.name end as name,
               f.mime, f.size, f.created_at, f.deleted_at
        from files f join rooms r on r.id = f.room_id
        where f.status = 'ready' order by f.size desc limit 10
      ) t),
    'growth', (
      select coalesce(jsonb_agg(t order by t.day), '[]') from (
        select d::date as day,
               coalesce(sum(e.bytes) filter (where e.type = 'file_upload'), 0) as bytes_in
        from generate_series(current_date - 29, current_date, interval '1 day') d
        left join events e on e.at >= d and e.at < d + interval '1 day'
        group by d
      ) t)
  );
$$;

-- Per-room summary used by the admin rooms list.
create or replace view room_stats as
  select r.id, r.created_at, r.last_active_at, r.expires_at, r.frozen_at, r.encrypted,
         (r.password_hash is not null) as has_password, r.ttl_days, r.quota_bytes,
         coalesce(f.files, 0) as files, coalesce(f.bytes, 0) as bytes,
         coalesce(s.devices, 0) as devices
  from rooms r
  left join lateral (
    select count(*) as files, sum(size) as bytes from files
    where room_id = r.id and status = 'ready' and deleted_at is null
  ) f on true
  left join lateral (
    select count(*) as devices from sessions
    where room_id = r.id and revoked_at is null and expires_at > now()
  ) s on true;

-- ---------- Lock everything down ----------
alter table rooms              enable row level security;
alter table sessions           enable row level security;
alter table room_links         enable row level security;
alter table files              enable row level security;
alter table snippets           enable row level security;
alter table snippet_versions   enable row level security;
alter table messages           enable row level security;
alter table push_subscriptions enable row level security;
alter table account_rooms      enable row level security;
alter table events             enable row level security;
alter table reports            enable row level security;
alter table blocks             enable row level security;
alter table settings           enable row level security;
alter table admin_audit        enable row level security;
alter table app_errors         enable row level security;
alter table rate_limits        enable row level security;

-- Views and functions bypass RLS, so the browser roles lose access entirely.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
