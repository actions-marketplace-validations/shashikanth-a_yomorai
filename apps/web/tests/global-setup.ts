import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FullConfig } from '@playwright/test';

const root = fileURLToPath(new URL('../../../', import.meta.url));
export const MANIFEST = fileURLToPath(new URL('../test-results/backend.json', import.meta.url));

/**
 * Starts tests/backend.ts in its own process (it runs real reviews in
 * Chromium, which takes a minute or two) and records how to reach it.
 * Playwright calls the returned function as the teardown.
 */
export default async function globalSetup(_config: FullConfig): Promise<() => Promise<void>> {
  const child = spawn(root + 'node_modules/.bin/tsx', ['--tsconfig', 'tsconfig.json', 'apps/web/tests/backend.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const line = await new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('the test backends did not start within 6 minutes')), 360_000);
    child.stdout.on('data', (chunk: Buffer) => {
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
  mkdirSync(fileURLToPath(new URL('../test-results/', import.meta.url)), { recursive: true });
  writeFileSync(MANIFEST, line);
  return async () => {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 500));
  };
}
