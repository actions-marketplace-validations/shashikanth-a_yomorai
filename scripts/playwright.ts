/**
 * Runs the Playwright suites and records their results as release evidence.
 *
 *   pnpm test:playwright              every suite
 *   pnpm test:playwright web landing  only the named suites
 *
 * Each suite writes verification/reports/junit-<suite>.xml. Playwright names a
 * test case's file relative to the suite's testDir; the report needs paths
 * relative to the repository root (that is how it decides which kind of
 * evidence a test is), so every <testcase> gets a repo-relative `file`
 * attribute after the run. A suite that fails to build still runs the others;
 * the exit code is non-zero when any suite failed.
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
}

export const SUITES: Suite[] = [
  { name: 'web', app: 'apps/web', testDir: 'tests', build: ['node_modules/.bin/vite', 'build'] },
  { name: 'landing', app: 'apps/landing', testDir: 'tests', build: ['node_modules/.bin/astro', 'build'] },
  { name: 'sample-app', app: 'apps/sample-app', testDir: 'e2e' },
];

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeAttr = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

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

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): number {
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.error) console.error(`${cmd}: ${r.error.message}`);
  return r.status ?? 1;
}

export function runSuite(suite: Suite): boolean {
  const appDir = join(root, suite.app);
  const out = join(reports, `junit-${suite.name}.xml`);
  rmSync(out, { force: true });
  if (suite.build) {
    const [cmd, ...args] = suite.build;
    console.log(`\n== ${suite.name}: building`);
    if (run(join(appDir, cmd!), args, appDir) !== 0) {
      console.error(`${suite.name}: build failed; suite not run`);
      return false;
    }
  }
  console.log(`\n== ${suite.name}: running Playwright`);
  const status = run(join(root, 'node_modules', '.bin', 'playwright'), ['test', '-c', 'playwright.config.ts', '--reporter=junit,list'], appDir, {
    ...process.env,
    PLAYWRIGHT_JUNIT_OUTPUT_NAME: out,
  });
  if (!existsSync(out)) {
    console.error(`${suite.name}: Playwright wrote no JUnit report`);
    return false;
  }
  writeFileSync(out, rewriteJUnitPaths(readFileSync(out, 'utf8'), `${suite.app}/${suite.testDir}`));
  return status === 0;
}

function main(): number {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((w) => !SUITES.some((s) => s.name === w));
  if (unknown.length) {
    console.error(`unknown suite(s): ${unknown.join(', ')}; known: ${SUITES.map((s) => s.name).join(', ')}`);
    return 2;
  }
  mkdirSync(reports, { recursive: true });
  const failed = SUITES.filter((s) => !wanted.length || wanted.includes(s.name)).filter((s) => !runSuite(s));
  if (failed.length) {
    console.error(`\nPlaywright suites failed: ${failed.map((s) => s.name).join(', ')}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
