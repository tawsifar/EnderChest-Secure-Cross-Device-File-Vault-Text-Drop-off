import path from 'node:path';
import express from 'express';
import { run } from './adapter';
import { runCleanup } from './lib/cleanup';
import { match } from './routes';

try {
  process.loadEnvFile(); // local .env for development; AI Studio/Cloud Run inject env directly
} catch {}

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  next();
});

// Cloud Run scales to zero, so there is no reliable cron: run cleanup at most hourly, triggered by traffic.
let lastCleanup = 0;
function maybeCleanup() {
  if (Date.now() - lastCleanup < 3_600_000 || !process.env.SUPABASE_URL) return;
  lastCleanup = Date.now();
  runCleanup().catch((err) => console.error('scheduled cleanup failed', err));
}

app.use('/api', async (req, res) => {
  const found = match(req.baseUrl + req.path);
  const handler = found?.mod[req.method as 'GET' | 'POST' | 'PATCH' | 'DELETE'];
  if (!found || !handler) return res.status(found ? 405 : 404).json({ error: 'Not found.' });
  maybeCleanup();
  await run(handler, found.params, req, res);
});

// Shares arrive here only if the service worker wasn't installed yet; the files can't be kept.
app.post('/share-target', (_req, res) => res.redirect(303, '/?shared=missed'));
app.get('/sw.js', (_req, res, next) => (res.setHeader('Cache-Control', 'no-cache'), next()));

async function start() {
  if (isProd) {
    const dist = path.join(process.cwd(), 'dist', 'public');
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  }
  app.listen(PORT, '0.0.0.0', () => console.log(`EnderChest running on http://localhost:${PORT}`));
}

start();
