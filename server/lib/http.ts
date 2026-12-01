import { after } from './after';
import { db } from './db';

export class ApiError extends Error {
  status: number;
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const ok = (data: unknown = { ok: true }, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export function logServerError(err: unknown, url?: string) {
  const e = err instanceof Error ? err : new Error(String(err));
  console.error(e);
  after(async () => {
    try {
      await db().from('app_errors').insert({
        source: 'server',
        message: e.message.slice(0, 500),
        stack: e.stack?.slice(0, 4000),
        url: url?.slice(0, 300),
      });
    } catch {}
  });
}

/** Wraps a route handler: ApiErrors become JSON responses, anything else is logged and hidden. */
export function api<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof ApiError) return ok({ error: err.message, ...err.extra }, err.status);
      logServerError(err, new URL(req.url).pathname);
      return ok({ error: 'Something went wrong. Please try again.' }, 500);
    }
  };
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') || 0) > 1_000_000) throw new ApiError(413, 'Request is too large.');
  try {
    const data = await req.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {}
  throw new ApiError(400, 'Invalid request body.');
}

// --- Validators for untrusted input ---

export function str(v: unknown, name: string, opts: { min?: number; max: number; optional?: false }): string;
export function str(v: unknown, name: string, opts: { min?: number; max: number; optional: true }): string | undefined;
export function str(v: unknown, name: string, opts: { min?: number; max: number; optional?: boolean }) {
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return undefined;
    throw new ApiError(400, `${name} is required.`);
  }
  if (typeof v !== 'string') throw new ApiError(400, `${name} must be text.`);
  if (v.length < (opts.min ?? 0)) throw new ApiError(400, `${name} must be at least ${opts.min} characters.`);
  if (v.length > opts.max) throw new ApiError(400, `${name} must be at most ${opts.max} characters.`);
  return v;
}

export function int(v: unknown, name: string, min: number, max: number, fallback?: number) {
  if ((v === undefined || v === null) && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new ApiError(400, `${name} must be a whole number between ${min} and ${max}.`);
  return v;
}

export function oneOf<T extends string>(v: unknown, name: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) throw new ApiError(400, `Invalid ${name}.`);
  return v as T;
}

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Removes control characters and path separators from a display name. Keeps "/" for folder uploads. */
export function cleanName(name: string) {
  return (
    name
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\:*?"<>|]/g, '_')
      .replace(/\/{2,}/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/(^|\/)\.\.(?=\/|$)/g, '$1_')
      .slice(0, 255) || 'file'
  );
}
