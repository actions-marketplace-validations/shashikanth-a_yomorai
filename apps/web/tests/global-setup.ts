import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FullConfig } from '@playwright/test';
import { prebuildVariants } from '../../../verification/e2e/variant-cache.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const results = fileURLToPath(new URL('../test-results/', import.meta.url));

/**
 * Where the backends of one Playwright worker slot are described. Tests read
 * the one of their own slot (`test.info().parallelIndex`), so every worker
 * has backends of its own: what a test changes in a backend (memory entries,
 * a corrupted blob, a tampered ledger, a started review) is seen only by the
 * tests that run after it in the same worker, exactly as when the whole file
 * ran in one worker.
 */
export const manifestPath = (parallelIndex: number): string => results + 'backend-' + parallelIndex + '.json';

/**
 * Starts tests/backend.ts in its own process (it runs real reviews in
 * Chromium, which takes a minute or two) and resolves with the line that
 * says how to reach it.
 */
function startBackends(): { child: ChildProcess; ready: Promise<string> } {
  const child = spawn(root + 'node_modules/.bin/tsx', ['--tsconfig', 'tsconfig.json', 'apps/web/tests/backend.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('the test backends did not start within 6 minutes')), 360_000);
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const nl = buffer.indexOf('\n');
      if (nl >= 0) {
        clearTimeout(timer);
        resolve(buffer.slice(0, nl));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('the test backends exited with code ' + code));
    });
  });
  return { child, ready };
}

/**
 * One set of backends per worker slot, started together (`workers` in
 * playwright.config.ts decides how many). Playwright calls the
 * returned function as the teardown.
 */
export default async function globalSetup(config: FullConfig): Promise<() => Promise<void>> {
  const slots = Math.max(1, config.workers);
  mkdirSync(results, { recursive: true });
  // Every backend serves sample variants: build each once, before they start.
  await prebuildVariants({ log: (line) => process.stderr.write(line + '\n') });
  const sets = Array.from({ length: slots }, () => startBackends());
  // Each backend closes its engines (and their browsers) on SIGTERM, then exits; one that does not within 15 s is killed.
  const stop = async () => {
    await Promise.all(
      sets.map(
        (s) =>
          new Promise<void>((resolve) => {
            if (s.child.exitCode !== null || s.child.signalCode !== null) return resolve();
            const timer = setTimeout(() => s.child.kill('SIGKILL'), 15_000);
            s.child.once('exit', () => (clearTimeout(timer), resolve()));
            s.child.kill('SIGTERM');
          }),
      ),
    );
  };
  try {
    const lines = await Promise.all(sets.map((s) => s.ready));
    lines.forEach((line, i) => writeFileSync(manifestPath(i), line));
    for (let i = slots; i < slots + 64; i++) rmSync(manifestPath(i), { force: true });
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}
