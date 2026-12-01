import type { Handler } from './adapter';
import * as account from './api/account';
import * as admin from './api/admin';
import * as adminExport from './api/admin.export';
import * as adminLogin from './api/admin.login';
import * as adminLogout from './api/admin.logout';
import * as config from './api/config';
import * as cron from './api/cron.cleanup';
import * as files from './api/files';
import * as file from './api/files._id._action';
import * as health from './api/health';
import * as room from './api/room';
import * as roomAction from './api/room._action';
import * as rooms from './api/rooms._action';
import * as snippets from './api/snippets';
import * as snippet from './api/snippets._id._action';
import * as telemetry from './api/telemetry._kind';

type Module = Partial<Record<'GET' | 'POST' | 'PATCH' | 'DELETE', Handler>>;

/**
 * Same URL scheme as the Next.js version. ":name" captures one segment, "*action" captures the rest
 * as an array (like Next's [[...action]]). More specific routes come first.
 */
export const ROUTES: [string, Module][] = [
  ['/api/config', config],
  ['/api/health', health],
  ['/api/telemetry/:kind', telemetry],
  ['/api/rooms/:action', rooms],
  ['/api/room', room],
  ['/api/room/:action', roomAction],
  ['/api/files', files],
  ['/api/files/:id/*action', file],
  ['/api/snippets', snippets],
  ['/api/snippets/:id/*action', snippet],
  ['/api/account', account],
  ['/api/cron/cleanup', cron],
  ['/api/admin/login', adminLogin],
  ['/api/admin/logout', adminLogout],
  ['/api/admin/export', adminExport],
  ['/api/admin/:view', admin],
] as [string, Module][];

export function match(pathname: string) {
  const parts = pathname.replace(/\/+$/, '').split('/');
  for (const [pattern, mod] of ROUTES) {
    const segs = pattern.split('/');
    const params: Record<string, unknown> = {};
    let ok = true;
    for (let i = 0; i < segs.length && ok; i++) {
      const s = segs[i];
      if (s.startsWith('*')) {
        params[s.slice(1)] = parts.slice(i).map(decodeURIComponent);
        return { mod, params };
      }
      if (parts[i] === undefined) ok = false;
      else if (s.startsWith(':')) params[s.slice(1)] = decodeURIComponent(parts[i]);
      else if (s !== parts[i]) ok = false;
    }
    if (ok && parts.length === segs.length) return { mod, params };
  }
  return null;
}
