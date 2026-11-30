/**
 * Critical mutation runner (VERIFY-005).
 *
 *   tsx verification/mutations/run.ts                run the whole catalogue
 *   tsx verification/mutations/run.ts --check        only check the catalogue against the plan and the tree
 *   tsx verification/mutations/run.ts --only <name>  run one mutation (repeatable)
 *   tsx verification/mutations/run.ts --keep         keep the temporary copies for inspection
 *   tsx verification/mutations/run.ts --json <path>  where to write results (default verification/reports/mutations.json)
 *   tsx verification/mutations/run.ts --concurrency <n> --timeout-minutes <n>
 *
 * The working tree is never modified. One snapshot of the repository is copied
 * to a temporary directory; the listed tests must pass there unmutated. Each
 * mutation is then applied to its own copy of that snapshot and the tests are
 * run again: the mutation is killed when at least one of them fails.
 *
 * Exit code: 0 when every mutation was killed, 1 when one survived or could
 * not be judged, 2 when the catalogue itself is inconsistent.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE } from './catalogue.ts';
import { applyMutation, checkCatalogue } from './check.ts';

const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/[/\\]$/, '');
const say = (line = ''): void => void process.stdout.write(line + '\n');

/* ---------------------------------------------------------------- options */

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const values = (name: string): string[] => argv.flatMap((a, i) => (a === name && argv[i + 1] !== undefined ? [argv[i + 1]!] : []));
const numberOption = (name: string, fallback: number): number => {
  const v = Number(values(name)[0] ?? fallback);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} needs a positive number`);
  return v;
};

const only = values('--only');
const keep = flag('--keep');
const jsonArg = values('--json')[0];
const jsonPath = jsonArg ? (isAbsolute(jsonArg) ? jsonArg : resolve(process.cwd(), jsonArg)) : join(root, 'verification', 'reports', 'mutations.json');
const concurrency = Math.floor(numberOption('--concurrency', 3));
const timeoutMs = numberOption('--timeout-minutes', 20) * 60_000;

/* ------------------------------------------------------------------ check */

const problems = checkCatalogue(root);
if (problems.length) {
  process.stderr.write(`Mutation catalogue problems (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}\n`);
  process.exit(2);
}
if (flag('--check')) {
  say(`Mutation catalogue: ok (${CATALOGUE.length} mutations, every anchor occurs exactly once, every test file exists)`);
  process.exit(0);
}

const unknown = only.filter((n) => !CATALOGUE.some((m) => m.name === n));
if (unknown.length) {
  process.stderr.write(`Unknown mutation(s): ${unknown.join(', ')}\nKnown: ${CATALOGUE.map((m) => m.name).join(', ')}\n`);
  process.exit(2);
}
const selected = only.length ? CATALOGUE.filter((m) => only.includes(m.name)) : CATALOGUE;

/* ------------------------------------------------------------------- copy */

/** Never copied: dependencies, version control, build output, caches, reports, local secrets and tooling. */
const SKIP_NAMES = new Set([
  'node_modules', '.git', 'dist', '.turbo', '.wrangler', '.astro', '.cache', 'coverage', 'test-results', 'playwright-report',
  '.stryker-tmp', '.local', '.claude', '.agents', '.tools', '.DS_Store', '.dev.vars',
]);
const skipped = (path: string): boolean => {
  const rel = relative(root, path).split(sep).join('/');
  if (rel === 'verification/reports') return true;
  const name = rel.split('/').pop() ?? '';
  return SKIP_NAMES.has(name) || (/^\.env(\..*)?$/.test(name) && name !== '.env.example');
};

/** Directories that hold a node_modules of their own: the root and every workspace package. */
function nodeModulesDirs(): string[] {
  const out = [''];
  for (const group of ['packages', 'apps']) {
    if (!existsSync(join(root, group))) continue;
    for (const name of readdirSync(join(root, group))) {
      if (existsSync(join(root, group, name, 'node_modules'))) out.push(join(group, name));
    }
  }
  return out.filter((d) => existsSync(join(root, d, 'node_modules')));
}

function snapshot(target: string): void {
  cpSync(root, target, { recursive: true, verbatimSymlinks: true, filter: (src) => !skipped(src) });
  // Nothing is reinstalled: the copy uses the installed dependencies through links.
  for (const dir of nodeModulesDirs()) {
    if (!existsSync(join(target, dir))) continue;
    symlinkSync(join(root, dir, 'node_modules'), join(target, dir, 'node_modules'), 'dir');
  }
}

/* ------------------------------------------------------------------ tests */

interface TestRun {
  /** The run completed and reported results. */
  completed: boolean;
  passed: boolean;
  /** `file › test title` of every failed test, or `file (did not load)`. */
  failures: string[];
  ranTests: number;
  detail: string;
  durationMs: number;
}

interface VitestJson {
  numTotalTests?: number;
  numFailedTests?: number;
  testResults?: { name: string; status: string; message?: string; assertionResults?: { fullName: string; status: string }[] }[];
}

function runVitest(cwd: string, tests: string[], label: string): Promise<TestRun> {
  const started = Date.now();
  const out = join(cwd, `.mutation-result-${label}.json`);
  rmSync(out, { force: true });
  return new Promise((done) => {
    // CI is cleared so the child does not also write the repository's JUnit file from inside the copy.
    const child = spawn(join(cwd, 'node_modules', '.bin', 'vitest'), ['run', ...tests, '--reporter=json', `--outputFile=${out}`], {
      cwd,
      env: { ...process.env, CI: '', FORCE_COLOR: '0', YOMORAI_VARIANT_CACHE: `mutation-${process.pid}-${label}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const collect = (chunk: Buffer): void => { log = (log + chunk.toString('utf8')).slice(-4000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    const finish = (code: number | null, spawnError?: Error): void => {
      clearTimeout(timer);
      const durationMs = Date.now() - started;
      const fail = (detail: string): TestRun => ({ completed: false, passed: false, failures: [], ranTests: 0, detail, durationMs });
      if (spawnError) return done(fail(`could not start vitest: ${spawnError.message}`));
      if (timedOut) return done(fail(`timed out after ${Math.round(timeoutMs / 60_000)} minutes`));
      let report: VitestJson;
      try {
        report = JSON.parse(readFileSync(out, 'utf8')) as VitestJson;
      } catch {
        return done(fail(`vitest exited with ${code} and wrote no results: ${log.trim().split('\n').slice(-6).join(' | ')}`));
      }
      const files = report.testResults ?? [];
      const failures: string[] = [];
      for (const f of files) {
        const file = relative(cwd, f.name).split(sep).join('/');
        const failed = (f.assertionResults ?? []).filter((a) => a.status === 'failed');
        for (const a of failed) failures.push(`${file} › ${a.fullName}`);
        if (f.status === 'failed' && failed.length === 0) failures.push(`${file} (did not load: ${(f.message ?? '').split('\n')[0]})`);
      }
      const ranTests = report.numTotalTests ?? 0;
      const missing = tests.filter((t) => !files.some((f) => relative(cwd, f.name).split(sep).join('/') === t));
      if (missing.length) return done(fail(`no results for ${missing.join(', ')}`));
      if (ranTests === 0 && failures.length === 0) return done(fail('no tests ran'));
      if (code !== 0 && failures.length === 0) return done(fail(`vitest exited with ${code} without a failed test: ${log.trim().split('\n').slice(-6).join(' | ')}`));
      done({ completed: true, passed: code === 0 && failures.length === 0, failures, ranTests, detail: '', durationMs });
    };
    child.on('error', (e) => finish(null, e));
    child.on('close', (code) => finish(code));
  });
}

async function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/* -------------------------------------------------------------------- run */

type Status = 'killed' | 'survived' | 'error';

interface Result {
  name: string;
  /** The field the verification report reads. An error is never counted as killed. */
  killed: boolean;
  status: Status;
  requirement: string;
  file: string;
  tests: string[];
  /** Failed tests that detected the defect. */
  killedBy: string[];
  detail: string;
  durationMs: number;
}

const slug = (s: string): string => s.replace(/[^a-z0-9]+/gi, '-');

async function main(): Promise<number> {
  // Resolved, because the test runner reports real paths (the temp directory is a link on some systems).
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'yomorai-mutations-')));
  const cleanup = (): void => {
    if (!keep) rmSync(work, { recursive: true, force: true });
    // Sample-application builds made by browser tests of this run (see verification/e2e/sample.ts).
    for (const name of readdirSync(tmpdir())) {
      if (name.startsWith(`yomorai-variants-mutation-${process.pid}-`)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
    }
  };
  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  try {
    const base = join(work, 'baseline');
    say(`Snapshot of ${root}\n      -> ${base}`);
    snapshot(base);

    // A snapshot taken while a colleague was mid-edit may differ from what was checked above.
    for (const m of selected) applyMutation(readFileSync(join(base, m.file), 'utf8'), m);

    // 1. Unmutated: every listed test file must pass, or a later failure proves nothing.
    const files = [...new Set(selected.flatMap((m) => m.tests))].sort();
    say(`Baseline: ${files.length} test file(s) on the unmutated copy, ${concurrency} at a time`);
    const baseline = new Map<string, TestRun>();
    await pool(files, concurrency, async (file) => {
      const run = await runVitest(base, [file], `baseline-${slug(file)}`);
      baseline.set(file, run);
      say(`  ${run.passed ? 'pass ' : 'FAIL '} ${file} (${run.ranTests} tests, ${(run.durationMs / 1000).toFixed(1)}s)${run.passed ? '' : ` ${run.detail || run.failures.slice(0, 3).join('; ')}`}`);
    });

    // 2. One copy per mutation.
    say(`Mutations: ${selected.length}, ${concurrency} at a time`);
    const results = await pool(selected, concurrency, async (m): Promise<Result> => {
      const result = (status: Status, detail: string, killedBy: string[] = [], durationMs = 0): Result => {
        const r: Result = { name: m.name, killed: status === 'killed', status, requirement: m.requirement, file: m.file, tests: m.tests, killedBy, detail, durationMs };
        say(`  ${status.padEnd(8)} ${m.name} (${(durationMs / 1000).toFixed(1)}s)${detail ? ` ${detail}` : ''}`);
        return r;
      };
      const broken = m.tests.filter((t) => !baseline.get(t)?.passed);
      if (broken.length) {
        const why = broken.map((t) => `${t}: ${baseline.get(t)?.detail || baseline.get(t)?.failures.slice(0, 2).join('; ') || 'failed'}`).join(' || ');
        return result('error', `tests do not pass without the mutation — ${why}`);
      }
      const dir = join(work, m.name);
      try {
        cpSync(base, dir, { recursive: true, verbatimSymlinks: true, filter: (src) => !/\.mutation-result-.*\.json$/.test(src) });
        const target = join(dir, m.file);
        writeFileSync(target, applyMutation(readFileSync(target, 'utf8'), m));
        const run = await runVitest(dir, m.tests, `mutant-${m.name}`);
        if (!run.completed) return result('error', run.detail, [], run.durationMs);
        if (run.passed) return result('survived', `all ${run.ranTests} tests in ${m.tests.join(', ')} still pass`, [], run.durationMs);
        return result('killed', '', run.failures, run.durationMs);
      } catch (error) {
        return result('error', (error as Error).message);
      } finally {
        if (!keep) rmSync(dir, { recursive: true, force: true });
      }
    });

    // 3. Report.
    mkdirSync(dirname(jsonPath), { recursive: true });
    let all = results;
    if (only.length && existsSync(jsonPath)) {
      // A partial run updates its own entries and leaves the others as they were.
      try {
        const previous = JSON.parse(readFileSync(jsonPath, 'utf8')) as Result[];
        const kept = previous.filter((p) => CATALOGUE.some((m) => m.name === p.name) && !results.some((r) => r.name === p.name));
        all = CATALOGUE.flatMap((m) => [...results, ...kept].filter((r) => r.name === m.name));
      } catch {
        all = results;
      }
    }
    writeFileSync(jsonPath, JSON.stringify(all, null, 2) + '\n');

    const width = Math.max(...results.map((r) => r.name.length));
    say();
    say(`${'Mutation'.padEnd(width)}  Requirement  Result    Detected by`);
    say(`${'-'.repeat(width)}  -----------  --------  -----------`);
    for (const r of results) {
      const by = r.status === 'killed' ? `${r.killedBy[0]}${r.killedBy.length > 1 ? ` (+${r.killedBy.length - 1} more)` : ''}` : r.detail;
      say(`${r.name.padEnd(width)}  ${r.requirement.padEnd(11)}  ${r.status.padEnd(8)}  ${by}`);
    }
    const count = (s: Status): number => results.filter((r) => r.status === s).length;
    say();
    say(`killed ${count('killed')}, survived ${count('survived')}, errors ${count('error')} of ${results.length}; results in ${relative(process.cwd(), jsonPath) || jsonPath}`);
    if (keep) say(`copies kept in ${work}`);
    return count('survived') + count('error') === 0 ? 0 : 1;
  } finally {
    cleanup();
  }
}

// Guard against a stray temp directory when statSync on the root fails early.
if (!statSync(root).isDirectory()) throw new Error(`not a directory: ${root}`);
main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`mutation run failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exit(2);
  },
);
