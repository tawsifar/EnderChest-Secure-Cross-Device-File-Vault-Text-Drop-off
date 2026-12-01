import { Readable } from 'node:stream';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { withAfter } from './lib/after';

export type Handler = (req: Request, ctx: { params: Promise<Record<string, unknown>> }) => Response | Promise<Response>;

/** Runs a Web-standard (Request → Response) handler inside Express, streaming the body both ways. */
export async function run(handler: Handler, params: Record<string, unknown>, req: ExpressRequest, res: ExpressResponse) {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] || req.protocol;
  const url = `${proto}://${req.headers.host}${req.originalUrl}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    // @ts-expect-error Node needs duplex for streamed request bodies
    duplex: hasBody ? 'half' : undefined,
  });

  try {
    const response = await withAfter(async () => handler(request, { params: Promise.resolve(params) }));
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key !== 'set-cookie') res.setHeader(key, value);
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader('set-cookie', cookies);
    if (!response.body) return res.end();
    Readable.fromWeb(response.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    console.error('unhandled route error', err);
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Please try again.' });
    else res.destroy();
  }
}
