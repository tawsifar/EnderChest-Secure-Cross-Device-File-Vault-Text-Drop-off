import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';

process.env.APP_SECRET = 'test-secret-that-is-long-enough';

const { generateCode, generatePin, normalizeCode, codeStrength } = await import('../shared/codes.ts');
const secure = await import('../shared/secure.ts');
const { parseUA } = await import('../shared/ua.ts');
const { makeZip, crc32 } = await import('../shared/zip.ts');
const { makePdf } = await import('../shared/pdf.ts');
const { highlight, looksLikeCode } = await import('../shared/highlight.ts');
const { vapidHeaders } = await import('../shared/vapid.ts');
const { toB64, fromB64 } = await import('../shared/b64.ts');
const { partCount, storedSize, PART_SIZE } = await import('../shared/constants.ts');

test('generated codes are strong and well-formed', () => {
  const codes = new Set(Array.from({ length: 200 }, generateCode));
  assert.equal(codes.size, 200);
  for (const c of codes) {
    assert.match(c, /^[a-z]+(-[a-z]+){3}-\d{2}$/);
    assert.equal(codeStrength(c), 'strong');
  }
  assert.match(generatePin(), /^\d{6}$/);
});

test('code normalization and strength', () => {
  assert.equal(normalizeCode('  My  Chest_Code '), 'my-chest-code');
  assert.equal(codeStrength('test'), 'weak');
  assert.equal(codeStrength('12345678901'), 'weak');
  assert.equal(codeStrength('obsidian-vault'), 'fair');
  assert.equal(codeStrength('obsidian-vault-404'), 'strong');
});

test('room code hashing is peppered and normalized', () => {
  assert.equal(secure.hashCode('Quick Drop'), secure.hashCode('quick-drop'));
  assert.notEqual(secure.hashCode('quick-drop'), secure.sha256('code:quick-drop'));
});

test('passwords round-trip through scrypt', () => {
  const h = secure.hashPassword('correct horse');
  assert.ok(secure.verifyPassword('correct horse', h));
  assert.ok(!secure.verifyPassword('wrong horse', h));
  assert.ok(!secure.verifyPassword('x', 'garbage'));
});

test('admin cookie verifies and expires', () => {
  const now = 1_700_000_000_000;
  const v = secure.signAdmin(1000, now);
  assert.ok(secure.verifyAdmin(v, now + 500));
  assert.ok(!secure.verifyAdmin(v, now + 1500));
  assert.ok(!secure.verifyAdmin(v.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), now));
  assert.ok(!secure.verifyAdmin(undefined));
});

test('user agent parsing', () => {
  const android = parseUA('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36');
  assert.deepEqual([android.device, android.os, android.browser], ['Mobile', 'Android', 'Chrome']);
  const win = parseUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36 Edg/126.0');
  assert.deepEqual([win.device, win.os, win.browser], ['Desktop', 'Windows', 'Edge']);
  assert.equal(parseUA('Googlebot/2.1').device, 'Bot');
});

test('crc32 matches the reference value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('zip archive has valid structure', () => {
  const zip = makeZip([
    { name: 'a.txt', data: new TextEncoder().encode('hello') },
    { name: 'a.txt', data: new TextEncoder().encode('dupe') },
    { name: 'folder/বাংলা.txt', data: new Uint8Array(0) },
  ]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const end = zip.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 3);
  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes('a (2).txt'));
});

test('pdf xref offsets point at objects', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = makePdf([{ jpeg, width: 100, height: 50 }, { jpeg, width: 50, height: 100 }]);
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  const xref = Number(text.match(/startxref\n(\d+)/)![1]);
  assert.ok(text.slice(xref).startsWith('xref'));
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 8);
  offsets.forEach((o, i) => assert.ok(text.slice(o).startsWith(`${i + 1} 0 obj`)));
});

test('highlighter tokenizes code and links', () => {
  assert.ok(looksLikeCode('const x = 1;'));
  assert.ok(!looksLikeCode('Buy milk and eggs'));
  const kinds = highlight('const s = "hi"; // note').map((t) => t.kind);
  assert.deepEqual(kinds.filter((k) => k !== 'txt'), ['kw', 'str', 'com']);
  const prose = highlight('see https://example.com today');
  assert.deepEqual(prose.map((t) => t.kind), ['txt', 'link', 'txt']);
  assert.equal(prose.map((t) => t.text).join(''), 'see https://example.com today');
});

test('vapid JWT is signed with the key pair', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
  const d = privateKey.export({ format: 'jwk' }).d!;
  const h = vapidHeaders('https://fcm.googleapis.com/fcm/send/abc', 'mailto:a@b.c', raw, d, 1_700_000_000_000);
  const [, jwt, k] = h.Authorization.match(/^vapid t=(.+), k=(.+)$/)!;
  assert.equal(k, raw);
  const [head, body, sig] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(body, 'base64url').toString()).aud, 'https://fcm.googleapis.com');
  const ok = verify('sha256', Buffer.from(`${head}.${body}`), { key: createPublicKey({ format: 'jwk', key: jwk }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
  assert.ok(ok);
});

test('base64url round trip and part math', () => {
  const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
  assert.deepEqual(fromB64(toB64(bytes)), bytes);
  assert.equal(partCount(0), 1);
  assert.equal(partCount(PART_SIZE), 1);
  assert.equal(partCount(PART_SIZE + 1), 2);
  assert.equal(storedSize(PART_SIZE + 1, true), PART_SIZE + 1 + 56);
});
