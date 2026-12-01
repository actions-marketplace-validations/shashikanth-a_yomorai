/**
 * Built sample-application variants, cached by content.
 *
 * A variant is cached by the content of everything that goes into its build:
 * the sample application (without node_modules and test output), the
 * variant's overlay, the lockfile (the Vite version) and the Node version. A
 * changed input gives a new directory, so a cached build is never stale, and
 * the cache can outlive a test run (CI restores it between runs). A finished
 * build is never written again: its files are made read-only.
 *
 *   YOMORAI_VARIANT_CACHE       an isolated cache under the temp directory
 *                               (the mutation runner gives every run its own)
 *   YOMORAI_VARIANT_CACHE_DIR   the cache directory itself (CI caches it)
 *
 * Test runs build every variant once, up front (`prebuildVariants`, from the
 * test projects' global setup), so tests only read the cache. Code outside a
 * test run (the dashboard test backends, the landing evidence) may build on
 * demand; a lock directory then keeps two processes from building the same
 * variant.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVariant, listVariants } from '../../apps/sample-app/scripts/build-variant.mjs';
import { outerTmpdir } from '../browser-scope.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const sampleAppDir = join(repoRoot, 'apps', 'sample-app');
const variantsDir = join(repoRoot, 'fixtures', 'variants');
const NOT_BUILD_INPUTS = new Set(['node_modules', 'test-results', 'playwright-report', 'dist', '.turbo', '.wrangler', '.DS_Store']);

/** Under the temporary directory outside any run's scope (browser-scope.ts), so the cache outlives the run. */
export const cacheRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  env.YOMORAI_VARIANT_CACHE ? join(outerTmpdir(), 'yomorai-variants-' + env.YOMORAI_VARIANT_CACHE) : (env.YOMORAI_VARIANT_CACHE_DIR ?? join(outerTmpdir(), 'yomorai-variants'));

/**
 * Set by `prebuildVariants` for the test workers it starts: every variant is in
 * this cache, and a test that finds one missing fails instead of building it.
 */
const PREBUILT = 'YOMORAI_VARIANTS_PREBUILT';

function hashTree(hash: ReturnType<typeof createHash>, dir: string, label: string): void {
  if (!existsSync(dir)) return;
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (NOT_BUILD_INPUTS.has(entry.name)) continue;
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) {
        const content = readFileSync(p);
        hash.update(`${label}:${relative(dir, p).split('\\').join('/')}\0${content.length}\0`).update(content);
      }
    }
  };
  walk(dir);
}

const inputHashes = new Map<string, string>();

/** Content hash of every input of the build of `name` ("baseline" or a variant with an overlay). */
export function variantInputHash(name: string): string {
  let h = inputHashes.get(name);
  if (!h) {
    // Not the runtime's version: tests read the cache under Bun while the builds run under Node, and the
    // build tools' versions are already pinned by the lockfile below.
    const hash = createHash('sha256').update(`variant ${name}\0`);
    hashTree(hash, sampleAppDir, 'app');
    if (name !== 'baseline') hashTree(hash, join(variantsDir, name, 'overlay'), 'overlay');
    const lock = join(repoRoot, 'pnpm-lock.yaml');
    if (existsSync(lock)) hash.update('lock\0').update(readFileSync(lock));
    h = hash.digest('hex').slice(0, 20);
    inputHashes.set(name, h);
  }
  return h;
}

export const variantDir = (name: string): string => join(cacheRoot(), `${name}-${variantInputHash(name)}`);
const isBuilt = (dir: string): boolean => existsSync(join(dir, 'variant.json'));

/** Files read-only, directories left writable (so a cache can still be deleted). */
function freeze(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) freeze(p);
    else if (entry.isFile()) chmodSync(p, 0o444);
  }
}

/**
 * One process builds a variant (it holds a lock directory while it does); the
 * others wait for the finished build. The build is made in a directory of its
 * own and moved into place in one rename, so a directory being served is never
 * written to. A lock older than the longest build is taken over.
 */
const LOCK_STALE_MS = 300_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildOnce(name: string, dir: string): Promise<string> {
  mkdirSync(cacheRoot(), { recursive: true });
  const lock = dir + '.lock';
  for (;;) {
    if (isBuilt(dir)) return dir;
    try {
      mkdirSync(lock);
      break;
    } catch {
      let age = 0;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        continue;
      }
      if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      else await pause(250);
    }
  }
  const scratch = dir + '.build-' + process.pid + '-' + Math.random().toString(36).slice(2);
  try {
    if (!isBuilt(dir)) {
      await buildVariant(name, scratch);
      freeze(scratch);
      renameSync(scratch, dir);
    }
    return dir;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}

const building = new Map<string, Promise<string>>();

/** The directory of the built variant `name`, building it first if this is not a prebuilt test run. */
export function builtVariant(name: string): Promise<string> {
  let p = building.get(name);
  if (!p) {
    const dir = variantDir(name);
    if (isBuilt(dir)) p = Promise.resolve(dir);
    else if (process.env[PREBUILT] === cacheRoot()) {
      p = Promise.reject(new Error(`sample variant "${name}" is not in the prebuilt cache ${dir}; the test run's global setup builds every variant (verification/e2e/variant-cache.ts)`));
    } else p = buildOnce(name, dir);
    building.set(name, p);
  }
  return p;
}

/** Every variant name: the baseline and each overlay under fixtures/variants. */
export async function allVariants(): Promise<string[]> {
  return ['baseline', ...(await listVariants())];
}

/**
 * Builds every variant that is not cached yet, a few at a time, then marks
 * this process's environment (inherited by the test workers it starts) as
 * prebuilt. Returns the names that had to be built.
 */
export async function prebuildVariants(opts: { concurrency?: number; log?: (line: string) => void } = {}): Promise<string[]> {
  const names = await allVariants();
  const missing = names.filter((n) => !isBuilt(variantDir(n)));
  const limit = Math.max(1, Math.min(missing.length, opts.concurrency ?? Math.max(1, Math.floor(availableParallelism() / 2))));
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < missing.length) {
      const name = missing[next++]!;
      const started = Date.now();
      await builtVariant(name);
      opts.log?.(`built sample variant ${name} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  process.env[PREBUILT] = cacheRoot();
  return missing;
}
