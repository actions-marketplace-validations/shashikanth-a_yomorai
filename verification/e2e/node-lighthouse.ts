/**
 * Lighthouse in a Node child process, behind the perf-runner HTTP service, as
 * it runs in production (the perf-runner container runs Node).
 *
 * The e2e tests run under Bun, where Puppeteer's accessible-name selectors
 * (`::-p-aria(...)`) never match (Bun 1.4.5; a CSS selector does), so a
 * scripted interaction for INP would time out. Measuring in Node keeps the
 * tests on the runtime the product uses.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { PerformanceProvider } from '@yomorai/core';
import { remotePerformanceProvider } from '../../apps/perf-runner/src/client.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

const SERVER = `
import { createRunnerServer, lighthousePerformanceProvider } from './apps/perf-runner/src/index.ts';
const provider = lighthousePerformanceProvider();
const server = createRunnerServer({ token: process.env.RUNNER_TOKEN, allowedOrigins: JSON.parse(process.env.RUNNER_ORIGINS), provider });
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port, name: provider.name })));
`;

export interface NodeLighthouse {
  provider: PerformanceProvider;
  close: () => Promise<void>;
}

export async function nodeLighthouse(allowedOrigins: string[]): Promise<NodeLighthouse> {
  const token = 'node-lighthouse-' + Math.random().toString(36).slice(2);
  const child: ChildProcess = spawn('node', ['--import', 'tsx', '--input-type=module', '-e', SERVER], {
    cwd: root,
    env: { ...process.env, RUNNER_TOKEN: token, RUNNER_ORIGINS: JSON.stringify(allowedOrigins) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  // The service prints one JSON line when it listens; anything else on stdout is skipped.
  const ready = await new Promise<{ port: number; name: string }>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('the Node Lighthouse service did not start within 60 s'));
    }, 60_000);
    const settle = (fn: () => void) => {
      clearTimeout(timer);
      fn();
    };
    createInterface({ input: child.stdout! }).on('line', (line) => {
      try {
        const v = JSON.parse(line) as { port?: unknown; name?: unknown };
        if (typeof v.port === 'number' && typeof v.name === 'string') settle(() => resolve({ port: v.port as number, name: v.name as string }));
      } catch {
        // not the ready line
      }
    });
    child.once('error', (e) => settle(() => reject(new Error(`could not start the Node Lighthouse service: ${e.message}`))));
    child.once('exit', (code, signal) => settle(() => reject(new Error(`the Node Lighthouse service exited (${signal ?? code}) before it was ready`))));
  });
  const remote = remotePerformanceProvider({ baseUrl: `http://127.0.0.1:${ready.port}`, token, fetch, name: ready.name });
  return {
    provider: { name: ready.name, measure: (input) => remote.measure(input) },
    close: () =>
      new Promise((resolve) => {
        // Exited already, by a code or a signal: its exit event has fired.
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}
