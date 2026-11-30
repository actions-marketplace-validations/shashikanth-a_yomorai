import { d1Driver, envSecretStore, perfRunnerProvider, R2BlobStore, secretValues } from '@yomorai/adapters-cloudflare';
import { systemClock, type GitHubPort, type PerformanceProvider } from '@yomorai/core';
import { createAppAuth, createGitHubClient } from '@yomorai/github';
import { createRedactor } from '@yomorai/security';
import { SqlMetadataStore } from '@yomorai/storage';
import { consoleSink, createLogger, type Logger } from '@yomorai/telemetry';
import type { Env } from './env.ts';
import { SECRET_NAMES } from './review-run.ts';

/** Ports built from bindings. Shared by the fetch handler, the agent, the ledger and the workflow. */

export const clock = systemClock;

export const redactedValues = (env: Env): string[] => secretValues(env, SECRET_NAMES);

export function loggerOf(env: Env, base: Record<string, unknown> = {}): Logger {
  const redactor = createRedactor(redactedValues(env));
  return createLogger({ sink: consoleSink, redact: (text) => redactor.redact(text), base });
}

export const storeOf = (env: Env): SqlMetadataStore => new SqlMetadataStore(d1Driver(env.DB), { clock, secretValues: redactedValues(env) });

export const evidenceOf = (env: Env): R2BlobStore => new R2BlobStore(env.EVIDENCE);

/** Prepared review inputs, kept apart from evidence so that retention never has to reason about them. */
export const inputsOf = (env: Env): R2BlobStore => new R2BlobStore(env.EVIDENCE, 'review-inputs/sha256/');

export const secretsOf = (env: Env) => envSecretStore(env);

const clients = new WeakMap<Env, Map<string, GitHubPort>>();

/**
 * A GitHub client for one installation of the customer's App (GH-003). The
 * installation token is cached inside the client and refreshed before it expires.
 */
export function githubOf(env: Env, installationId: string): GitHubPort | null {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) return null;
  let byInstallation = clients.get(env);
  if (!byInstallation) clients.set(env, (byInstallation = new Map()));
  let client = byInstallation.get(installationId);
  if (!client) {
    const auth = createAppAuth({ appId: env.GITHUB_APP_ID, privateKeyPem: env.GITHUB_APP_PRIVATE_KEY, installationId, fetch: (input, init) => fetch(input, init), clock });
    client = createGitHubClient({ auth, fetch: (input, init) => fetch(input, init), app: { id: Number(env.GITHUB_APP_ID) } });
    byInstallation.set(installationId, client);
  }
  return client;
}

export function performanceOf(env: Env): PerformanceProvider | null {
  if (!env.PERF_RUNNER_TOKEN) return null;
  return perfRunnerProvider({
    token: env.PERF_RUNNER_TOKEN,
    ...(env.PERF_RUNNER_URL ? { serviceUrl: env.PERF_RUNNER_URL } : {}),
    ...(env.PERF_RUNNER ? { container: env.PERF_RUNNER as unknown as NonNullable<Parameters<typeof perfRunnerProvider>[0]['container']> } : {}),
    fetch: (input, init) => fetch(input, init),
  });
}

/** Agents are named by repository, lower-cased so that every spelling reaches the same object. */
export const agentName = (repository: string): string => repository.toLowerCase();
