import type { PerformanceProvider } from '@yomorai/core';
import { remotePerformanceProvider } from '../../../apps/perf-runner/src/client.ts';

/**
 * A Durable Object namespace whose objects run the performance runner's
 * container, declared structurally.
 * https://developers.cloudflare.com/containers/api/durable-object-container/
 */
export interface ContainerNamespaceLike {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}

export interface PerfRunnerOptions {
  /** The runner's `RUNNER_TOKEN`; every request carries it. */
  token: string;
  /** The container binding. Used when no `serviceUrl` is given. */
  container?: ContainerNamespaceLike;
  /** Which container instance to use. One name means one shared instance. */
  instance?: string;
  /** A runner reachable over HTTP instead of a container, e.g. on another host. */
  serviceUrl?: string;
  fetch?: typeof fetch;
}

/**
 * The Lighthouse runner as a `PerformanceProvider` (PERF-005): POST `/measure`
 * with `{ url, formFactor, runs, interaction? }` and a bearer token, answered
 * with a `PerfMeasurement`. Lighthouse cannot run inside a Worker, so it runs
 * in a container (or any host) and the Worker only calls it.
 * Returns null when neither a container nor a URL is configured.
 */
export function perfRunnerProvider(opts: PerfRunnerOptions): PerformanceProvider | null {
  if (opts.serviceUrl) {
    return remotePerformanceProvider({ baseUrl: opts.serviceUrl, token: opts.token, fetch: opts.fetch ?? fetch, name: 'perf-runner-remote' });
  }
  const container = opts.container;
  if (!container) return null;
  const instance = opts.instance ?? 'perf-runner';
  // The host name is never resolved: the request is handed to the container's Durable Object.
  const viaContainer = ((input: RequestInfo | URL, init?: RequestInit) => container.getByName(instance).fetch(new Request(input as RequestInfo, init))) as typeof fetch;
  return remotePerformanceProvider({ baseUrl: 'http://perf-runner.internal', token: opts.token, fetch: viaContainer, name: 'perf-runner-container' });
}
