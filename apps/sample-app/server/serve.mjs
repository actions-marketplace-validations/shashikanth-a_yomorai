#!/usr/bin/env node
// Local server for the Larkspur Goods sample storefront.
//
// Serves a built copy of the app (static files with SPA fallback) together
// with a small in-memory API. Node built-ins only.
//
//   node server/serve.mjs --dir <distDir> --port <n> [--sha <40hex>] [--name <label>]
//
// Programmatic use:
//
//   const server = await startServer({ dir, port: 0, sha, name });
//   server.url; server.requests(); server.reset(); await server.close();
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_SHA = '0'.repeat(40);
export const TEST_EMAIL = 'tester@example.com';
export const TEST_PASSWORD = 'correct-horse';
export const TEST_MFA_CODE = '424242';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

// The cart is fixed on purpose: adding to it is acknowledged but never changes
// what GET /api/cart returns, so every server shows the same checkout.
const CART = {
  items: [
    { id: 'stoneware-mug', name: 'Stoneware Mug', quantity: 2, price: 1400 },
    { id: 'linen-throw', name: 'Linen Throw', quantity: 1, price: 6800 },
  ],
  total: 9600,
};

const ORDER_HISTORY = [
  { id: 'ord_1042', date: '2026-03-14', total: 4600 },
  { id: 'ord_0977', date: '2025-11-02', total: 9600 },
];

const CAPTCHA_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Challenge placeholder</title>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; background: #f9f9f9; color: #1d2330; }
      main { display: flex; align-items: center; gap: 12px; height: 76px; padding: 0 16px; }
      input { width: 24px; height: 24px; margin: 0; }
    </style>
  </head>
  <body>
    <main>
      <input type="checkbox" id="recaptcha-anchor" class="recaptcha-checkbox" disabled />
      <label for="recaptcha-anchor">I'm not a robot (placeholder)</label>
    </main>
  </body>
</html>
`;

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_SLOW_MS = 30_000;

function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
    req.on('aborted', () => rejectBody(new Error('aborted')));
  });
}

function parseCookies(header) {
  const cookies = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return cookies;
}

/**
 * @param {{ dir: string, port?: number, sha?: string, name?: string, host?: string }} options
 */
export async function startServer({ dir, port = 0, sha = DEFAULT_SHA, name = 'sample-app', host = '127.0.0.1' }) {
  const root = resolve(dir);
  const indexPath = join(root, 'index.html');
  await stat(indexPath);

  /** @type {{ method: string, path: string, query: string, time: string }[]} */
  let log = [];
  /** @type {Map<string, { email: string, mfaVerified: boolean }>} */
  const sessions = new Map();

  function send(res, status, body, headers = {}) {
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(body);
    res.writeHead(status, {
      'Cache-Control': 'no-store',
      'Content-Length': payload.length,
      'X-Served-By': name,
      ...headers,
    });
    res.end(res.req.method === 'HEAD' ? undefined : payload);
  }

  function sendJson(res, status, value, headers = {}) {
    send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  }

  function sendText(res, status, text) {
    send(res, status, text, { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  /** Resolves to the parsed JSON body, or undefined after answering 400. */
  async function readJson(req, res) {
    try {
      const value = JSON.parse(await readBody(req));
      if (value !== null && typeof value === 'object') return value;
    } catch {
      // fall through to the 400 below
    }
    sendJson(res, 400, { ok: false, error: 'invalid_json' });
    return undefined;
  }

  function sessionOf(req) {
    const token = parseCookies(req.headers.cookie).session;
    const session = token ? sessions.get(token) : undefined;
    return session ? { token, session } : undefined;
  }

  async function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method not allowed');
      return;
    }
    let filePath = indexPath;
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      decoded = '/';
    }
    const candidate = resolve(root, `.${decoded}`);
    if (candidate !== root && candidate.startsWith(root + sep)) {
      try {
        if ((await stat(candidate)).isFile()) filePath = candidate;
      } catch {
        // unknown path: single-page-application fallback
      }
    }
    const info = await stat(filePath);
    res.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'X-Served-By': name,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  async function handleApi(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    switch (route) {
      case 'GET /api/cart':
        return sendJson(res, 200, CART);
      case 'POST /api/cart': {
        const body = await readJson(req, res);
        if (!body) return undefined;
        if (typeof body.id !== 'string' || body.id === '') return sendJson(res, 400, { ok: false, error: 'invalid_item' });
        return sendJson(res, 200, { ok: true, added: { id: body.id, quantity: Number(body.quantity) || 1 } });
      }
      case 'POST /api/orders': {
        const body = await readJson(req, res);
        if (!body) return undefined;
        const complete = ['name', 'email', 'address'].every((key) => typeof body[key] === 'string' && body[key].trim() !== '');
        if (!complete) return sendJson(res, 400, { ok: false, error: 'invalid_order' });
        return sendJson(res, 200, { ok: true, id: 'ord_1' });
      }
      case 'POST /api/contact': {
        const body = await readJson(req, res);
        if (!body) return undefined;
        return sendJson(res, 200, { ok: true });
      }
      case 'POST /api/login': {
        const body = await readJson(req, res);
        if (!body) return undefined;
        if (body.email !== TEST_EMAIL || body.password !== TEST_PASSWORD) {
          return sendJson(res, 401, { ok: false, error: 'invalid_credentials' });
        }
        const token = randomBytes(24).toString('hex');
        sessions.set(token, { email: TEST_EMAIL, mfaVerified: false });
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `session=${token}; HttpOnly; Path=/; SameSite=Lax` });
      }
      case 'GET /api/account': {
        const current = sessionOf(req);
        if (!current) return sendJson(res, 401, { ok: false, error: 'unauthenticated' });
        return sendJson(res, 200, {
          email: current.session.email,
          mfaVerified: current.session.mfaVerified,
          orders: ORDER_HISTORY,
        });
      }
      case 'DELETE /api/account': {
        const current = sessionOf(req);
        if (!current) return sendJson(res, 401, { ok: false, error: 'unauthenticated' });
        sessions.delete(current.token);
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' });
      }
      case 'POST /api/mfa': {
        const body = await readJson(req, res);
        if (!body) return undefined;
        if (body.code !== TEST_MFA_CODE) return sendJson(res, 401, { ok: false, error: 'invalid_code' });
        const current = sessionOf(req);
        if (current) current.session.mfaVerified = true;
        return sendJson(res, 200, { ok: true, verified: true });
      }
      case 'GET /api/slow': {
        const requested = Number(url.searchParams.get('ms'));
        const ms = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), MAX_SLOW_MS) : 0;
        await new Promise((done) => setTimeout(done, ms));
        if (res.destroyed) return undefined;
        return sendJson(res, 200, { ok: true, ms });
      }
      default:
        return sendJson(res, 404, { ok: false, error: 'not_found' });
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const { pathname } = url;

    // Control endpoints are not part of the request log.
    if (pathname === '/__requests' && req.method === 'GET') return sendJson(res, 200, log);
    if (pathname === '/__reset' && req.method === 'POST') {
      reset();
      return sendJson(res, 200, { ok: true });
    }

    // Recorded on arrival, before any handling, so requests that are later
    // aborted by the client still appear.
    log.push({ method: req.method ?? 'GET', path: pathname, query: url.search, time: new Date().toISOString() });

    if (pathname === '/build-id') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');
      return sendText(res, 200, sha);
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) return handleApi(req, res, url);
    if (pathname.startsWith('/__captcha/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');
      return send(res, 200, CAPTCHA_PAGE, { 'Content-Type': 'text/html; charset=utf-8' });
    }
    if (pathname.startsWith('/__')) return sendText(res, 404, 'Not found');
    return serveStatic(req, res, pathname);
  }

  function reset() {
    log = [];
    sessions.clear();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else if (!res.destroyed) sendText(res, 500, 'Internal server error');
    });
  });

  await new Promise((listening, failed) => {
    server.once('error', failed);
    server.listen(port, host, () => {
      server.off('error', failed);
      listening(undefined);
    });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    sha,
    name,
    /** Every request received so far, oldest first. */
    requests: () => log.map((entry) => ({ ...entry })),
    /** Clears the request log and all sessions. */
    reset,
    close: () =>
      new Promise((closed) => {
        server.close(() => closed(undefined));
        server.closeAllConnections();
      }),
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag.startsWith('--')) continue;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    options[flag.slice(2)] = value;
    index += 1;
  }
  return options;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const here = fileURLToPath(new URL('.', import.meta.url));
  const dir = args.dir ?? join(here, '..', 'dist');
  const sha = args.sha ?? DEFAULT_SHA;
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('--sha must be 40 lowercase hexadecimal characters');
  const port = args.port === undefined ? 4173 : Number(args.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be an integer between 0 and 65535');

  const server = await startServer({ dir, port, sha, name: args.name ?? 'sample-app', host: args.host ?? '127.0.0.1' });
  process.stdout.write(`${server.name} listening on ${server.url} (build ${server.sha})\n`);

  const stop = () => {
    server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
