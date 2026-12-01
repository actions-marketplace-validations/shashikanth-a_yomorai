/**
 * Runs the Playwright suites and records their results as release evidence.
 *
 *   pnpm test:playwright                          every suite
 *   pnpm test:playwright web landing              only the named suites
 *   pnpm test:playwright landing --phase timing   one phase of a suite (see below)
 *   pnpm test:playwright landing --no-build       without building first
 *
 * Each suite writes verification/reports/junit-<suite>.xml. Playwright names a
 * test case's file relative to the suite's testDir; the report needs paths
 * relative to the repository root (that is how it decides which kind of
 * evidence a test is), so every <testcase> gets a repo-relative `file`
 * attribute after the run. A suite that fails to build still runs the others;
 * the exit code is non-zero when any suite failed.
 *
 * A suite with phases runs each phase (a Playwright project) as a run of its
 * own, one after the other, and merges their results into one file; a phase
 * run on its own with --phase writes junit-<suite>-<phase>.xml. The landing
 * page's timing measurements are such a phase: they run alone, after the rest
 * (`pnpm verify` runs them when nothing else is running).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const reports = join(root, 'verification', 'reports');

export interface Suite {
  name: string;
  /** Directory of the app, relative to the repository root. */
  app: string;
  /** Playwright testDir, relative to the app. */
  testDir: string;
  /** Command (relative to the app) that builds what the suite serves, if any. */
  build?: string[];
  /** Playwright projects run one after another, each on its own (--no-deps). */
  phases?: string[];
}

export const SUITES: Suite[] = [
  { name: 'web', app: 'apps/web', testDir: 'tests', build: ['node_modules/.bin/vite', 'build'] },
  { name: 'landing', app: 'apps/landing', testDir: 'tests', build: ['node_modules/.bin/astro', 'build'], phases: ['site', 'timing'] },
  { name: 'sample-app', app: 'apps/sample-app', testDir: 'e2e' },
];

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeAttr = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/**
 * Gives every <testcase> a repo-relative `file` attribute. Playwright's
 * `classname` is the spec file relative to testDir (e.g. "dashboard.spec.ts").
 */
export function rewriteJUnitPaths(xml: string, prefix: string): string {
  const base = prefix.endsWith('/') ? prefix : prefix + '/';
  return xml.replace(/<testcase\b([^>]*?)(\/?>)/g, (_all, attrs: string, close: string) => {
    const classname = /\bclassname="([^"]*)"/.exec(attrs)?.[1];
    if (classname === undefined) return `<testcase${attrs}${close}`;
    const relative = unescapeAttr(classname).replace(/\\/g, '/');
    const file = relative.startsWith(base) ? relative : base + relative;
    const rest = attrs.replace(/\s\bfile="[^"]*"/, '');
    return `<testcase${rest} file="${escapeAttr(file)}"${close}`;
  });
}

/**
 * One <testsuites> document from several: all their <testsuite> elements,
 * with the counts on the root summed.
 */
export function mergeJUnit(documents: string[]): string {
  if (documents.length === 1) return documents[0]!;
  const totals = { tests: 0, failures: 0, skipped: 0, errors: 0, time: 0 };
  const bodies = documents.map((xml) => {
    const open = /<testsuites\b([^>]*)>/.exec(xml);
    if (open) {
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
        const value = new RegExp(`\\b${key}="([^"]*)"`).exec(open[1]!)?.[1];
        totals[key] += Number(value ?? 0) || 0;
      }
    }
    const start = open ? open.index + open[0].length : 0;
    const end = xml.lastIndexOf('</testsuites>');
    return xml.slice(start, end >= start ? end : undefined).trim();
  });
  const attrs = `id="" name="" tests="${totals.tests}" failures="${totals.failures}" skipped="${totals.skipped}" errors="${totals.errors}" time="${totals.time}"`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites ${attrs}>\n${bodies.join('\n')}\n</testsuites>\n`;
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): number {
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.error) console.error(`${cmd}: ${r.error.message}`);
  return r.status ?? 1;
}

export interface RunOptions {
  /** Run only this phase (a Playwright project of the suite). */
  phase?: string;
  /** false: do not build first (an earlier run built it). */
  build?: boolean;
}

export function runSuite(suite: Suite, opts: RunOptions = {}): boolean {
  const appDir = join(root, suite.app);
  const phases: (string | undefined)[] = opts.phase ? [opts.phase] : (suite.phases ?? [undefined]);
  const out = join(reports, opts.phase ? `junit-${suite.name}-${opts.phase}.xml` : `junit-${suite.name}.xml`);
  rmSync(out, { force: true });
  if (suite.build && opts.build !== false) {
    const [cmd, ...args] = suite.build;
    console.log(`\n== ${suite.name}: building`);
    if (run(join(appDir, cmd!), args, appDir) !== 0) {
      console.error(`${suite.name}: build failed; suite not run`);
      return false;
    }
  }
  let ok = true;
  const documents: string[] = [];
  for (const phase of phases) {
    const label = phase ? `${suite.name} (${phase})` : suite.name;
    const part = phase ? join(reports, `.junit-${suite.name}-${phase}.part.xml`) : out;
    rmSync(part, { force: true });
    console.log(`\n== ${label}: running Playwright`);
    const args = ['test', '-c', 'playwright.config.ts', '--reporter=junit,list', ...(phase ? ['--project', phase, '--no-deps'] : [])];
    const status = run(join(root, 'node_modules', '.bin', 'playwright'), args, appDir, { ...process.env, PLAYWRIGHT_JUNIT_OUTPUT_NAME: part });
    if (!existsSync(part)) {
      console.error(`${label}: Playwright wrote no JUnit report`);
      ok = false;
      continue;
    }
    documents.push(readFileSync(part, 'utf8'));
    if (part !== out) rmSync(part, { force: true });
    if (status !== 0) ok = false;
  }
  if (documents.length) writeFileSync(out, rewriteJUnitPaths(mergeJUnit(documents), `${suite.app}/${suite.testDir}`));
  return ok && documents.length === phases.length;
}

function main(): number {
  const argv = process.argv.slice(2);
  const phaseAt = argv.indexOf('--phase');
  const phase = phaseAt >= 0 ? argv[phaseAt + 1] : undefined;
  if (phaseAt >= 0 && (!phase || phase.startsWith('--'))) {
    console.error('--phase needs a name');
    return 2;
  }
  const wanted = argv.filter((a, i) => !a.startsWith('--') && !(phaseAt >= 0 && i === phaseAt + 1));
  const unknown = wanted.filter((w) => !SUITES.some((s) => s.name === w));
  if (unknown.length) {
    console.error(`unknown suite(s): ${unknown.join(', ')}; known: ${SUITES.map((s) => s.name).join(', ')}`);
    return 2;
  }
  const selected = SUITES.filter((s) => !wanted.length || wanted.includes(s.name));
  if (phase) {
    const without = selected.filter((s) => !s.phases?.includes(phase));
    if (without.length) {
      console.error(`--phase ${phase} is not a phase of ${without.map((s) => s.name).join(', ')}`);
      return 2;
    }
  }
  mkdirSync(reports, { recursive: true });
  const failed = selected.filter((s) => !runSuite(s, { ...(phase ? { phase } : {}), build: !argv.includes('--no-build') }));
  if (failed.length) {
    console.error(`\nPlaywright suites failed: ${failed.map((s) => s.name).join(', ')}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
