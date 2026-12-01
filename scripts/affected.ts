/**
 * What a change can reach: the test files and verification stages to run for
 * the files changed since a base commit (pull requests run only these;
 * `main` and releases run everything).
 *
 *   tsx scripts/affected.ts origin/main          JSON: { all, reason, tests, stages }
 *   tsx scripts/affected.ts origin/main --files  the test files, one per line
 *
 * A test file depends on every file its static imports reach, transitively
 * (`@yomorai/<name>` is packages/<name>/src/index.ts), and on every repository
 * file it names in a string literal (entry points it spawns, such as
 * apps/cli/src/bin.ts). It is selected when one of those changed.
 *
 * Conservative by construction: a changed file that no test reaches, other
 * than documentation, selects everything, and so does a change to the
 * toolchain (package manifests, the lockfile, TypeScript or test
 * configuration, this script). Missing a test costs a regression; running one
 * too many costs seconds.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE } from '../verification/mutations/catalogue.ts';
import { SUITES, filesOf } from './suites.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const rel = (abs: string) => relative(root, abs).split('\\').join('/');

/** Changes that never affect a test result (recorded durations only balance CI shards). */
const DOCS = [/\.md$/, /^openspec\//, /^docs\//, /^LICENSE$/, /^\.github\/ISSUE_TEMPLATE\//, /^verification\/test-timings\.json$/];
/** Changes that may affect every test. */
const TOOLCHAIN = [
  /(^|\/)package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /^\.nvmrc$/,
  /^scripts\/(test|suites|affected|verify)\.ts$/,
  /^verification\/bun-preload\.ts$/,
  /^verification\/browser-scope\.ts$/,
  /^\.github\/workflows\//,
];

/**
 * Verification stages other than the bun test suites. A stage is selected when a changed file is under one of
 * its directories, or is reached (imports, named paths) from one of its root files: the Playwright suites'
 * specs and backends, and for the mutations the test files that kill each mutant (verification/mutations/).
 */
const STAGES: { name: string; dirs: RegExp[]; roots: () => string[] }[] = [
  { name: 'playwright-web', dirs: [/^apps\/web\//], roots: () => ['apps/web/tests/dashboard.spec.ts', 'apps/web/tests/global-setup.ts', 'apps/web/tests/backend.ts'] },
  { name: 'playwright-landing', dirs: [/^apps\/landing\//], roots: () => ['apps/landing/tests/landing.spec.ts'] },
  { name: 'playwright-sample', dirs: [/^apps\/sample-app\//], roots: () => ['apps/sample-app/e2e/smoke.spec.ts'] },
  { name: 'tlc', dirs: [/^formal\//], roots: () => [] },
  { name: 'mutations', dirs: [/^verification\/mutations\//], roots: () => [...new Set(CATALOGUE.flatMap((m) => [m.file, ...m.tests]))] },
];

/**
 * Read by computed paths (a variant name joined into a path), which the import graph cannot see: a change here
 * selects everything.
 */
const COMPUTED = [/^fixtures\//];

const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;
const PATH_LITERAL = /['"`]((?:\.{1,2}\/|apps\/|packages\/|verification\/|scripts\/|fixtures\/|formal\/)[\w@./-]+\.(?:ts|tsx|mjs|js|tla|cfg|json))['"`]/g;

function resolveImport(from: string, spec: string): string | null {
  let target: string;
  if (spec.startsWith('@yomorai/')) target = join(root, 'packages', spec.slice('@yomorai/'.length).split('/')[0]!, 'src', 'index.ts');
  else if (spec.startsWith('.')) target = resolve(dirname(from), spec);
  else return null;
  for (const candidate of [target, target + '.ts', target + '.tsx', join(target, 'index.ts')]) if (existsSync(candidate) && candidate.match(/\.(ts|tsx|mjs|js)$/)) return candidate;
  return null;
}

function edges(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out = new Set<string>();
  for (const m of text.matchAll(IMPORT)) {
    const target = resolveImport(file, m[1] ?? m[2] ?? m[3]!);
    if (target) out.add(target);
  }
  for (const m of text.matchAll(PATH_LITERAL)) {
    for (const candidate of [resolve(dirname(file), m[1]!), join(root, m[1]!)]) if (existsSync(candidate)) out.add(candidate);
  }
  return [...out];
}

/** Every file a test file reaches, itself included. */
function closure(start: string, memo: Map<string, string[]>): Set<string> {
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    const f = stack.pop()!;
    let next = memo.get(f);
    if (!next) memo.set(f, (next = edges(f)));
    for (const n of next)
      if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
  }
  return seen;
}

export interface Affected {
  all: boolean;
  reason: string;
  tests: string[];
  stages: string[];
}

export function affected(changed: string[]): Affected {
  const everything = (reason: string): Affected => ({ all: true, reason, tests: SUITES.flatMap(filesOf), stages: STAGES.map((s) => s.name) });
  const relevant = changed.filter((f) => !DOCS.some((d) => d.test(f)));
  if (!relevant.length) return { all: false, reason: 'documentation only', tests: [], stages: [] };
  const tool = relevant.find((f) => TOOLCHAIN.some((t) => t.test(f)));
  if (tool) return everything(`toolchain file changed: ${tool}`);

  const computed = relevant.find((f) => COMPUTED.some((c) => c.test(f)));
  if (computed) return everything(`read by computed paths: ${computed}`);

  const memo = new Map<string, string[]>();
  const reachOf = (file: string) => new Set([...closure(join(root, file), memo)].map(rel));
  const reach = new Map<string, Set<string>>();
  for (const test of SUITES.flatMap(filesOf)) reach.set(test, reachOf(test));
  const reached = new Set([...reach.values()].flatMap((s) => [...s]));

  const stages: string[] = [];
  for (const stage of STAGES) {
    const from = new Set(stage.roots().flatMap((r) => [...reachOf(r)]));
    if (relevant.some((f) => stage.dirs.some((d) => d.test(f)) || from.has(f))) stages.push(stage.name);
    for (const f of from) reached.add(f);
  }
  // A file no bun test and no stage reaches might affect anything.
  const unreached = relevant.find((f) => !reached.has(f) && !STAGES.some((s) => s.dirs.some((d) => d.test(f))));
  if (unreached) return everything(`no test reaches ${unreached}`);

  const tests = [...reach].filter(([, files]) => relevant.some((f) => files.has(f))).map(([t]) => t);
  return { all: false, reason: `${relevant.length} changed file(s)`, tests, stages };
}

export function changedSince(base: string): string[] {
  const out = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: root, encoding: 'utf8' });
  const local = execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return [...new Set((out + local).split('\n').filter(Boolean))];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const base = process.argv[2];
  if (!base) {
    process.stderr.write('usage: tsx scripts/affected.ts <base-ref> [--files]\n');
    process.exit(2);
  }
  const a = affected(changedSince(base));
  if (process.argv.includes('--files')) process.stdout.write(a.tests.join('\n') + (a.tests.length ? '\n' : ''));
  else process.stdout.write(JSON.stringify(a, null, 2) + '\n');
}
