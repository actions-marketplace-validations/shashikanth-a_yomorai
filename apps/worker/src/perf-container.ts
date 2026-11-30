import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';

const PORT = 8080;
const START_ATTEMPTS = 40;

/**
 * The performance runner's container (PERF-005): Lighthouse and Chrome in a
 * Node image (`apps/perf-runner/Dockerfile`), started on demand and stopped
 * after ten idle minutes. Requests are passed through unchanged; the runner
 * itself checks the bearer token and the allowed origins.
 *
 * https://developers.cloudflare.com/containers/api/durable-object-container/
 */
export class PerfRunner extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (!container) return Response.json({ code: 'provider_unavailable', message: 'This Durable Object has no container attached.', retryable: false }, { status: 503 });
    if (!container.running) {
      container.start({ env: { RUNNER_TOKEN: this.env.PERF_RUNNER_TOKEN ?? '', PORT: String(PORT) }, enableInternet: true });
      await container.setInactivityTimeout(10 * 60_000);
    }
    const body = request.body ? await request.arrayBuffer() : null;
    let last: unknown = null;
    // The port opens a moment after the container starts.
    for (let attempt = 0; attempt < START_ATTEMPTS; attempt++) {
      try {
        return await container.getTcpPort(PORT).fetch(new Request(request.url, { method: request.method, headers: request.headers, body }));
      } catch (error) {
        last = error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return Response.json({ code: 'provider_unavailable', message: 'The performance runner did not start: ' + (last instanceof Error ? last.name : 'error'), retryable: true }, { status: 503 });
  }
}
