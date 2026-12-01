import { hashIp } from '@shared/secure';
import { parseUA, type DeviceInfo } from '@shared/ua';

export interface Ctx {
  ipHash: string;
  visitorId: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  device: DeviceInfo;
  referrer: string | null;
}

const TZ = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decode(v: string | null) {
  if (!v) return null;
  try {
    return decodeURIComponent(v).slice(0, 80);
  } catch {
    return null;
  }
}

/** Who is calling: anonymous visitor id, hashed IP, Vercel geo headers and parsed user agent. */
export function getCtx(req: Request | Headers): Ctx {
  const h = req instanceof Headers ? req : req.headers;
  const ip = h.get('x-real-ip') || h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const visitor = h.get('x-ec-visitor');
  const referrer = h.get('x-ec-referrer');
  let refHost: string | null = null;
  try {
    refHost = referrer ? new URL(referrer).hostname.slice(0, 100) : null;
  } catch {}
  // Vercel/App Engine send geo headers; Cloud Run doesn't, so fall back to the browser's time zone
  // (e.g. "Asia/Dhaka") instead of sending IPs to a third-party lookup service.
  const tz = h.get('x-ec-tz');
  const zone = tz && TZ.test(tz) ? tz : null;
  const appEngineCountry = h.get('x-appengine-country');
  return {
    ipHash: hashIp(ip),
    visitorId: visitor && UUID.test(visitor) ? visitor.toLowerCase() : null,
    country: h.get('x-vercel-ip-country') || (appEngineCountry && appEngineCountry !== 'ZZ' ? appEngineCountry : null),
    region: decode(h.get('x-vercel-ip-country-region')) || zone,
    city: decode(h.get('x-vercel-ip-city')) || zone?.split('/').pop()?.replace(/_/g, ' ') || null,
    device: parseUA(h.get('user-agent')),
    referrer: refHost,
  };
}
