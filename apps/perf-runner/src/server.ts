/**
 * The performance runner as a small HTTP service, for running in a container.
 *
 *   GET  /healthz   liveness; no authentication
 *   POST /measure   { url, formFactor, runs, interaction? } -> PerfMeasurement
 *
 * Every `/measure` call needs `Authorization: Bearer <RUNNER_TOKEN>`. Only
 * URLs whose origin is listed in `ALLOWED_ORIGINS` are measured, so the
 * service cannot be used to reach other hosts on its network.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { PerformanceProvider } from '@yomorai/core';
import { ScenarioStep } from '@yomorai/schemas';
import { lighthousePerformanceProvider } from './lighthouse.ts';

export const MeasureRequest = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  formFactor: z.enum(['desktop', 'mobile']),
  runs: z.number().int().min(1).max(15),
  interaction: z.array(ScenarioStep).max(50).optional(),
});
export type MeasureRequest = z.infer<typeof MeasureRequest>;

export interface RunnerServerOptions {
  token: string;
  /** Exact origins, e.g. `https://app.example.com`. */
  allowedOrigins: string[];
  provider: PerformanceProvider;
}

const MAX_BODY_BYTES = 256 * 1024;
const digest = (s: string) => createHash('sha256').update(s).digest();

/** Origins from a comma-separated list. Entries that are not origins are ignored. */
export function parseAllowedOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => {
      try {
        const u = new URL(s);
        return u.protocol === 'http:' || u.protocol === 'https:' ? [u.origin] : [];
      } catch {
        return [];
      }
    });
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        resolve(null);
        req.resume();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createRunnerServer(opts: RunnerServerOptions): Server {
  if (opts.token.length < 16) throw new Error('RUNNER_TOKEN must be at least 16 characters');
  const expected = digest(opts.token);
  const allowed = new Set(opts.allowedOrigins);
  // Lighthouse results are only stable with one audit at a time on the machine.
  let queue: Promise<unknown> = Promise.resolve();

  const send = (res: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
    res.end(text);
  };
  const refuse = (res: ServerResponse, status: number, code: string, message: string) => send(res, status, { code, message, retryable: false });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? '/', 'http://runner').pathname;
    if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true, provider: opts.provider.name });
    if (path !== '/measure') return refuse(res, 404, 'not_found', 'Unknown path.');
    if (req.method !== 'POST') return refuse(res, 405, 'invalid_input', 'Use POST.');

    const header = req.headers.authorization ?? '';
    const presented = /^Bearer (.+)$/.exec(header)?.[1] ?? '';
    if (!presented || !timingSafeEqual(digest(presented), expected)) {
      res.setHeader('www-authenticate', 'Bearer');
      return refuse(res, 401, 'not_authorized', 'A valid bearer token is required.');
    }

    const raw = await readBody(req);
    if (raw === null) return refuse(res, 413, 'invalid_input', 'The request body is too large.');
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return refuse(res, 400, 'invalid_input', 'The request body is not JSON.');
    }
    const parsed = MeasureRequest.safeParse(json);
    if (!parsed.success)
      return refuse(
        res,
        422,
        'invalid_input',
        parsed.error.issues
          .map((i) => i.path.join('.') + ': ' + i.message)
          .join('; ')
          .slice(0, 500),
      );

    const target = new URL(parsed.data.url);
    if (target.username || target.password) return refuse(res, 422, 'invalid_input', 'URLs with credentials are not measured.');
    if (!allowed.has(target.origin)) return refuse(res, 403, 'origin_not_allowed', 'The origin ' + target.origin + ' is not in ALLOWED_ORIGINS.');

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const job = queue.then(() => opts.provider.measure({ ...parsed.data, signal: abort.signal }));
    queue = job.catch(() => {});
    try {
      send(res, 200, await job);
    } catch (error) {
      console.error('measure failed:', error instanceof Error ? error.message : String(error));
      send(res, 502, { code: 'provider_unavailable', message: 'The measurement could not be performed: ' + (error instanceof Error ? error.message : String(error)).slice(0, 300), retryable: true });
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error('request failed:', error instanceof Error ? error.message : String(error));
      if (!res.headersSent) refuse(res, 500, 'internal', 'Internal error.');
      else res.end();
    });
  });
}

/** Starts the service from the environment: RUNNER_TOKEN, ALLOWED_ORIGINS, PORT, CHROME_PATH, CHROME_FLAGS. */
export function main(env: NodeJS.ProcessEnv = process.env): Server {
  const token = env.RUNNER_TOKEN ?? '';
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (!token) throw new Error('RUNNER_TOKEN is not set');
  if (allowedOrigins.length === 0) throw new Error('ALLOWED_ORIGINS is empty: no URL could be measured');
  const provider = lighthousePerformanceProvider({
    name: env.RUNNER_NAME ?? 'lighthouse-container',
    ...(env.CHROME_PATH ? { chromePath: env.CHROME_PATH } : {}),
    chromeFlags: (env.CHROME_FLAGS ?? '').split(/\s+/).filter(Boolean),
  });
  const server = createRunnerServer({ token, allowedOrigins, provider });
  const port = Number(env.PORT ?? 8080);
  server.listen(port, '0.0.0.0', () => console.log('perf-runner listening on :' + port + ' for ' + allowedOrigins.join(', ')));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => server.close(() => process.exit(0)));
  return server;
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) main();
