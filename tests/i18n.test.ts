import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const { BN } = await import('../src/client/bn.ts');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'admin' ? [] : files(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

test('every user-facing string has a Bangla translation', () => {
  const keys = new Set<string>();
  for (const f of [...files('src/components'), ...files('src/client')]) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
  }
  const activity = readFileSync('src/components/room/Activity.tsx', 'utf8');
  const textMap = activity.slice(activity.indexOf('const TEXT'), activity.indexOf('};', activity.indexOf('const TEXT')));
  for (const m of textMap.matchAll(/^\s+\w+: '([^']+)',$/gm)) keys.add(m[1]);
  ['Owner', 'Can edit', 'View only', 'Upload only'].forEach((k) => keys.add(k));

  const missing = [...keys].filter((k) => !(k in BN));
  assert.deepEqual(missing, [], `Missing Bangla translations:\n${missing.join('\n')}`);
  for (const [en, bn] of Object.entries(BN)) {
    const vars = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    assert.deepEqual(vars(bn), vars(en), `Placeholder mismatch in "${en}"`);
  }
});
