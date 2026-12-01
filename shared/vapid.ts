// VAPID (RFC 8292) auth for payload-less web push. Avoids pulling in the web-push package.
import { createPrivateKey, sign } from 'node:crypto';

export function vapidHeaders(endpoint: string, subject: string, publicKey: string, privateKeyD: string, now = Date.now()) {
  const pub = Buffer.from(publicKey, 'base64url'); // 65-byte uncompressed P-256 point
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: privateKeyD,
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33, 65).toString('base64url'),
    },
  });
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { Authorization: `vapid t=${unsigned}.${signature}, k=${publicKey}`, TTL: '3600', Urgency: 'normal' };
}
