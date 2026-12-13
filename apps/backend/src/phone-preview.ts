import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';

const renderer = fileURLToPath(new URL('../../desktop/dist', import.meta.url));
const mediaCookie = '__Host-voxmedia';
const testLifetimeMs = 24 * 60 * 60 * 1000;
type PreviewRequest = Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } };

function ipv4Number(address: string): number {
  return address.split('.').reduce((value, part) => (value << 8) | Number(part), 0);
}

export function configurePhonePreview(host: string, port: number) {
  const [first, second] = host.split('.').map(Number);
  const isPrivate = first === 10 || (first === 172 && second! >= 16 && second! <= 31) ||
    (first === 192 && second === 168);
  const adapter = Object.values(networkInterfaces()).flat().find(item => item?.family === 'IPv4' && item.address === host && !item.internal);
  if (!isIPv4(host) || !isPrivate || !adapter || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('The phone preview requires an assigned private IPv4 address and a valid port.');
  }
  const authority = `${host}:${port}`;
  const mask = ipv4Number(adapter.netmask);
  const network = ipv4Number(host) & mask;
  return configurePhonePreviewOrigin(`http://${authority}`, peer => Boolean(peer && isIPv4(peer) && (ipv4Number(peer) & mask) === network));
}

export function configureRemotePhonePreview(origin: string) {
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) {
    throw new Error('The remote phone preview requires an HTTPS Cloudflare Quick Tunnel origin.');
  }
  const code = process.env.VOX_PHONE_MEDIA_TEST_CODE?.trim();
  if (code && !/^[a-zA-Z0-9_-]{16,64}$/.test(code)) throw new Error('Use a random phone test code of at least 16 characters.');
  return configurePhonePreviewOrigin(origin, peer => peer === '127.0.0.1', code);
}

function secretMatches(candidate: unknown, expected: string) {
  return typeof candidate === 'string' && Buffer.byteLength(candidate) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}

function configurePhonePreviewOrigin(origin: string, allowsPeer: (peer: string | undefined) => boolean, code?: string) {
  if (process.env.NODE_ENV === 'production') throw new Error('The phone preview is for development only.');
  Object.assign(process.env, {
    NODE_ENV: 'development',
    CORS_ORIGIN: origin,
    TRUST_PROXY: 'false',
    PREVIEW_TALLY_COMPANY_NAME: '',
    TALLY_REQUIRE_LIVE_CATALOG: 'false',
    LLM_PROVIDER: 'mock',
    BILL_VISION_PROVIDER: 'tesseract',
    GEMINI_API_KEY: '',
    GOOGLE_API_KEY: '',
    GEMINI_PAID_PROJECT_CONFIRMED: 'false',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    CONNECTOR_TOKEN_SECRET: randomBytes(32).toString('hex'),
  });
  const authority = new URL(origin).host;
  const mediaTest = code ? { code, token: randomBytes(32).toString('base64url'), expiresAt: Date.now() + testLifetimeMs } : undefined;
  return { origin, mediaTest,
    allowsRequest: (req: PreviewRequest) => req.headers.host === authority && allowsPeer(req.socket.remoteAddress) &&
      (!req.headers.origin || req.headers.origin === origin),
    hasMediaSession: (req: PreviewRequest) => Boolean(mediaTest && Date.now() < mediaTest.expiresAt &&
      req.headers.cookie?.split(';').some(value => secretMatches(value.trim(), `${mediaCookie}=${mediaTest.token}`))),
  };
}

const readRoutes = new Set([
  '/health', '/api/v1/dashboard/summary', '/api/v1/sales/summary', '/api/v1/customers', '/api/v1/products',
  '/api/v1/invoices/drafts', '/api/v1/tally/status', '/api/v1/business/settings',
  '/api/v1/privacy/notice', '/api/v1/privacy/requests', '/api/v1/compliance/settings',
  '/api/v1/system/status', '/api/v1/users', '/api/v1/audit-logs',
]);
const mediaRoutes = new Set(['/api/v1/voice/interpret', '/api/v1/bills/scan']);

const unlockPage = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>VoxInvoice phone test</title><style>body{font:17px system-ui;color:#eaf4ed;background:#101612;margin:12vh auto;padding:0 24px;max-width:420px}input,button{box-sizing:border-box;width:100%;min-height:48px;font:inherit;border-radius:8px;margin-top:10px;padding:8px}button{background:#a1e4c6;color:#12201a;border:0}label{display:block}</style>
<main><h1>VoxInvoice phone test</h1><p>Test typed invoice commands and the bill scanner using sample data.</p><form method="post" action="/unlock">
<label for="code">Temporary access code</label><input id="code" name="code" type="password" required maxlength="64" autocapitalize="none" autocomplete="off" spellcheck="false"><button>Open test workspace</button></form></main></html>`;

export async function phonePreviewApp(api: Express, config: ReturnType<typeof configurePhonePreview>): Promise<Express> {
  const html = await readFile(new URL('../../desktop/dist/index.html', import.meta.url), 'utf8');
  const mediaMeta = config.mediaTest ? '<meta name="vox-phone-media-test" content="enabled" />' : '';
  const index = html.replace('</head>', `<meta name="vox-phone-preview" content="same-origin" />${mediaMeta}</head>`);
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!config.allowsRequest(req)) {
      res.sendStatus(403);
      return;
    }
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  const mediaTest = config.mediaTest;
  if (mediaTest) {
    app.use((_req, res, next) => {
      res.set({ 'Cache-Control': 'no-store', 'Permissions-Policy': 'microphone=(self), camera=(self)', 'X-Frame-Options': 'DENY' });
      if (Date.now() >= mediaTest.expiresAt) res.status(410).send('The temporary VoxInvoice phone test has expired.');
      else next();
    });
    app.post('/unlock', rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false,
      validate: { xForwardedForHeader: false } }), express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
      if (!secretMatches(req.body?.code, mediaTest.code)) { res.status(401).send('The access code did not match. Go back and try again.'); return; }
      res.cookie(mediaCookie, mediaTest.token, { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: mediaTest.expiresAt - Date.now() });
      res.redirect(303, '/');
    });
    app.use((req, res, next) => {
      if (config.hasMediaSession(req)) { next(); return; }
      if (req.method === 'GET' && req.path === '/') {
        res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
          'Referrer-Policy': 'same-origin' });
        res.type('html').send(unlockPage);
      } else res.sendStatus(401);
    });
  }
  // Keep one aggregate preview login limit behind the tunnel. Forwarded client IPs are not used.
  app.post('/api/v1/preview/session', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    validate: { xForwardedForHeader: false } }));
  app.use((req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/api/')) {
      const readAllowed = req.method === 'GET' && readRoutes.has(req.path);
      const previewSession = req.method === 'POST' && req.path === '/api/v1/preview/session';
      const logout = req.method === 'POST' && req.path === '/api/v1/auth/logout';
      const mediaAllowed = mediaTest && req.method === 'POST' && mediaRoutes.has(req.path);
      if (readAllowed || previewSession || logout || mediaAllowed) api(req, res, next);
      else res.status(403).json({ userMessage: 'This sample workspace cannot save or issue invoices.' });
      return;
    }
    next();
  });
  app.get('/', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('html').send(index);
  });
  app.use('/assets', express.static(`${renderer}/assets`, { index: false, maxAge: '1d', immutable: true }));
  return app;
}
