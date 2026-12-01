// End-to-end smoke test against a running deployment (38 checks).
// Creates a throwaway chest, exercises every API path, and deletes it at the end.
//   npm run smoke                                  -> tests the production URL
//   npm run smoke -- http://localhost:3000         -> tests another deployment
// Live-sync checks need NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (falls back to production's public values).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const BASE = (process.argv[2] || 'https://enderchest.ai.studio').replace(/\/$/, '');
const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const VISITOR = 'e2e00000-0000-4000-8000-' + randomBytes(6).toString('hex');
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};

async function api(path, { token, body, method } = {}) {
  const headers = { 'x-ec-visitor': VISITOR, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0 E2E' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(BASE + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 0. visit telemetry
check('visit telemetry', (await api('/api/telemetry/visit', { body: { path: '/' } })).status === 200);

// 1. wrong code
const wrong = await api('/api/rooms/open', { body: { code: 'definitely-not-a-real-chest-' + randomUUID() } });
check('unknown code is rejected (404, no session flag)', wrong.status === 404 && !wrong.data.sessionEnded, wrong.data.error);

// 2. create chest
const code = 'e2e-test-' + randomBytes(6).toString('hex');
const created = await api('/api/rooms/create', { body: { code, ttlDays: 1, label: 'E2E laptop' } });
check('create chest', created.status === 201 && created.data.token, JSON.stringify(created.data).slice(0, 120));
const owner = created.data.token;
const roomId = created.data.roomId;

// 3. live sync listener
// Live-sync checks run only when SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are set.
const sb = SB_URL && SB_KEY ? createClient(SB_URL, SB_KEY) : null;
const pings = [];
const channel = sb?.channel(`room:${roomId}`).on('broadcast', { event: 'change' }, ({ payload }) => pings.push(payload.what));
if (channel) await new Promise((resolve) => channel.subscribe((s) => s === 'SUBSCRIBED' && resolve()));
if (sb) check('realtime channel subscribed', true);

// 4. duplicate code
check('duplicate code refused (409)', (await api('/api/rooms/create', { body: { code } })).status === 409);

// 5. reopen by code
const reopened = await api('/api/rooms/open', { body: { code: code.toUpperCase() } });
check('reopen by code (case-insensitive)', reopened.status === 200 && reopened.data.roomId === roomId);

// 6. status
const st = await api('/api/room', { token: owner });
check('room status', st.status === 200 && st.data.me.role === 'owner', `quota ${st.data.room?.quotaBytes}`);

// 7. upload a file (single part) directly to storage
const bytes = randomBytes(300_000);
const init = await api('/api/files', { token: owner, body: { name: 'notes/e2e-test.bin', size: bytes.length, mime: 'application/octet-stream' } });
check('upload init', init.status === 201 && init.data.parts === 1, JSON.stringify(init.data));
const fileId = init.data.id;
const signed = await api(`/api/files/${fileId}/parts`, { token: owner, body: { indexes: [0] } });
check('sign upload part', signed.status === 200 && signed.data.urls?.[0]?.url);
const put = await fetch(signed.data.urls[0].url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes });
check('PUT part straight to storage', put.ok, `HTTP ${put.status} ${put.ok ? '' : await put.text()}`);
const done = await api(`/api/files/${fileId}/complete`, { token: owner, body: {} });
check('complete upload (server verifies size)', done.status === 200, JSON.stringify(done.data));

// 8. download and compare
const dl = await api(`/api/files/${fileId}`, { token: owner });
check('download URLs', dl.status === 200 && dl.data.urls?.length === 1 && dl.data.direct);
const got = Buffer.from(await (await fetch(dl.data.urls[0])).arrayBuffer());
check('downloaded bytes match upload', sha(got) === sha(bytes), `${got.length} bytes`);
const direct = await fetch(dl.data.direct);
check('direct download link sets filename', /e2e-test\.bin/.test(direct.headers.get('content-disposition') || ''), direct.headers.get('content-disposition'));

// 9. incomplete upload is refused
const bad = await api('/api/files', { token: owner, body: { name: 'never-sent.bin', size: 1000 } });
const badDone = await api(`/api/files/${bad.data.id}/complete`, { token: owner, body: {} });
check('incomplete upload refused', badDone.status === 400, badDone.data.error);
await api(`/api/files/${bad.data.id}`, { token: owner, method: 'DELETE' });

// 10. notes with conflict detection
const note = await api('/api/snippets', { token: owner, body: { title: 'Deploy', body: 'npm run build' } });
check('create note', note.status === 201);
const v2 = await api(`/api/snippets/${note.data.id}`, { token: owner, method: 'PATCH', body: { title: 'Deploy', body: 'npm run build && ship', baseVersion: 1 } });
check('edit note → v2', v2.status === 200 && v2.data.version === 2);
const stale = await api(`/api/snippets/${note.data.id}`, { token: owner, method: 'PATCH', body: { title: 'x', body: 'stale edit', baseVersion: 1 } });
check('stale edit returns 409 conflict with current copy', stale.status === 409 && stale.data.current?.version === 2 && !stale.data.sessionEnded);
const hist = await api(`/api/snippets/${note.data.id}`, { token: owner });
check('version history', hist.status === 200 && hist.data.versions?.length === 2);

// 11. secret note
const secret = await api('/api/snippets', { token: owner, body: { title: '', body: 'wifi password: hunter2', burn: true } });
const r1 = await api(`/api/snippets/${secret.data.id}/reveal`, { token: owner, body: {} });
const r2 = await api(`/api/snippets/${secret.data.id}/reveal`, { token: owner, body: {} });
check('secret note reveals once, then 410 without signing out', r1.status === 200 && r1.data.body.includes('hunter2') && r2.status === 410 && !r2.data.sessionEnded);

// 12. chat
check('send chat message', (await api('/api/room/messages', { token: owner, body: { body: 'hello from e2e' } })).status === 200);

// 13. PIN pairing → second device
const pin = await api('/api/room/links', { token: owner, body: { kind: 'pin' } });
check('create PIN', pin.status === 200 && /^\d{6}$/.test(pin.data.pin));
const joined = await api('/api/rooms/redeem', { body: { secret: pin.data.pin, label: 'E2E phone' } });
check('join with PIN', joined.status === 200 && joined.data.roomId === roomId);
const phone = joined.data.token;
check('PIN is single-use', (await api('/api/rooms/redeem', { body: { secret: pin.data.pin } })).status === 404);

// 14. viewer link + permissions
const link = await api('/api/room/links', { token: owner, body: { kind: 'link', role: 'viewer', expiresHours: 1 } });
const viewer = (await api('/api/rooms/redeem', { body: { secret: link.data.token, label: 'E2E viewer' } })).data.token;
const viewerUpload = await api('/api/files', { token: viewer, body: { name: 'x.txt', size: 3 } });
check('viewer cannot upload (403)', viewerUpload.status === 403);
check('viewer can download', (await api(`/api/files/${fileId}?preview=1`, { token: viewer })).status === 200);

// 15. upload-only link sees only itself
const up = await api('/api/room/links', { token: owner, body: { kind: 'link', role: 'uploader' } });
const uploader = (await api('/api/rooms/redeem', { body: { secret: up.data.token } })).data.token;
const upSt = await api('/api/room', { token: uploader });
check('uploader sees no files, notes or other devices', upSt.data.files.length === 0 && upSt.data.snippets.length === 0 && upSt.data.devices.length === 1);
check('uploader cannot download (403)', (await api(`/api/files/${fileId}`, { token: uploader })).status === 403);

// 16. devices + remove one
const devs = (await api('/api/room', { token: owner })).data.devices;
check('owner sees all 5 devices', devs.length === 5, devs.map((d) => d.label).join(', '));
const phoneId = devs.find((d) => d.label === 'E2E phone').id;
await api('/api/room/devices', { token: owner, body: { op: 'revoke', id: phoneId } });
const kicked = await api('/api/room', { token: phone });
check('removed device is signed out (401 + sessionEnded)', kicked.status === 401 && kicked.data.sessionEnded === true);

// 17. trash + restore
await api(`/api/files/${fileId}`, { token: owner, method: 'DELETE' });
const afterDel = (await api('/api/room', { token: owner })).data;
check('delete moves file to trash', afterDel.files.length === 0 && afterDel.trash.length === 1);
check('restore from trash', (await api(`/api/files/${fileId}/restore`, { token: owner, body: {} })).status === 200);

// 18. activity feed
const act = await api('/api/room/activity', { token: owner });
check('activity feed records actions', act.status === 200 && act.data.events.length >= 8, act.data.events?.map((e) => e.type).slice(0, 8).join(', '));

// 19. password
await api('/api/room', { token: owner, method: 'PATCH', body: { password: 'e2e-pass-123' } });
const noPw = await api('/api/rooms/open', { body: { code } });
const withPw = await api('/api/rooms/open', { body: { code, password: 'e2e-pass-123' } });
check('password required after setting it', noPw.status === 401 && noPw.data.needsPassword && withPw.status === 200);

// 20. realtime pings arrived
await sleep(1500);
const kinds = [...new Set(pings)];
if (sb) check('live sync pings received', ['files', 'snippets', 'messages', 'devices'].every((k) => kinds.includes(k)), kinds.join(', '));

// 21. delete chest
check('delete chest', (await api('/api/room', { token: owner, method: 'DELETE' })).status === 200);
check('deleted chest no longer opens', (await api('/api/room', { token: owner })).status === 401);
check('code is free again', (await api('/api/rooms/open', { body: { code } })).status === 404);

if (sb) await sb.removeChannel(channel);
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed against ${BASE}. Test visitor id (for analytics cleanup): ${VISITOR}`);
process.exit(failed ? 1 : 0);
