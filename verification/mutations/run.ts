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
 * Runs are concurrent (--concurrency, default half the cores): a mutation
 * starts as soon as the unmutated runs of its own tests have passed, and the
 * slowest work (by the durations of the previous report) starts first. Every
 * mutant has its own copy, so nothing one mutant changes reaches another; the
 * results are written in catalogue order, as a one-at-a-time run writes them.
 * The sample-application builds the browser tests serve come from the shared,
 * read-only variant cache, built once before any run starts: a build is
 * addressed by the content of every input (verification/e2e/variant-cache.ts),
 * which no mutation of the catalogue touches, and a changed input would get a
 * build of its own, so no mutant can see another's build.
 *
 * Exit code: 0 when every mutation was killed, 1 when one survived or could
 * not be judged, 2 when the catalogue itself is inconsistent.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE, type Mutation } from './catalogue.ts';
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
const concurrency = Math.floor(numberOption('--concurrency', Math.max(2, Math.floor(availableParallelism() / 2))));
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
  'node_modules',
  '.git',
  'dist',
  '.turbo',
  '.wrangler',
  '.astro',
  '.cache',
  'coverage',
  'test-results',
  'playwright-report',
  '.stryker-tmp',
  '.local',
  '.claude',
  '.agents',
  '.tools',
  '.DS_Store',
  '.dev.vars',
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

/** One test case of a JUnit report written by `bun test`. */
interface JunitCase {
  file: string;
  name: string;
  failed: boolean;
}

function readJunit(text: string, cwd: string): { files: Set<string>; cases: JunitCase[] } {
  // Read as the release report reads JUnit (verification/traceability/status.ts, not imported: this file is
  // also run from copies that hold only it): entities decoded, paths relative to the copy in whatever form
  // the runner wrote them.
  const unescape = (v: string) =>
    v
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const attr = (head: string, name: string) => unescape(head.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? '');
  const path = (file: string) => (file.startsWith(cwd + sep) ? file.slice(cwd.length + 1) : file).replace(/^\.\//, '').split(sep).join('/');
  const files = new Set<string>();
  for (const m of text.matchAll(/<testsuite\b([^>]*)>/g)) if (attr(m[1]!, 'file')) files.add(path(attr(m[1]!, 'file')));
  const cases: JunitCase[] = [];
  for (const m of text.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    cases.push({ file: path(attr(m[1]!, 'file')), name: attr(m[1]!, 'classname') + ' › ' + attr(m[1]!, 'name'), failed: /<(failure|error)\b/.test(m[3] ?? '') });
  }
  return { files, cases };
}

/** Process groups of the test runs in progress. */
const running = new Set<number>();
function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

function runTests(cwd: string, tests: string[], label: string): Promise<TestRun> {
  const started = Date.now();
  const out = join(cwd, `.mutation-result-${label}.xml`);
  rmSync(out, { force: true });
  return new Promise((done) => {
    // CI is cleared so the child does not also write the repository's JUnit file from inside the copy.
    const child = spawn(join(cwd, 'node_modules', '.bin', 'tsx'), ['scripts/test.ts', '--workers', '1', '--junit', out, '--files', ...tests], {
      cwd,
      env: { ...process.env, CI: '', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group, so a timeout stops the test run, its workers and their browsers together.
      detached: true,
    });
    running.add(child.pid!);
    let log = '';
    const collect = (chunk: Buffer): void => {
      log = (log + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid!);
    }, timeoutMs);
    const finish = (code: number | null, spawnError?: Error): void => {
      clearTimeout(timer);
      running.delete(child.pid!);
      const durationMs = Date.now() - started;
      const fail = (detail: string): TestRun => ({ completed: false, passed: false, failures: [], ranTests: 0, detail, durationMs });
      if (spawnError) return done(fail(`could not start the test run: ${spawnError.message}`));
      if (timedOut) return done(fail(`timed out after ${Math.round(timeoutMs / 60_000)} minutes`));
      // scripts/test.ts writes one report per bun process (-rest and -e2e when e2e and other suites are mixed).
      const reports = [out, out.replace(/\.xml$/, '-rest.xml'), out.replace(/\.xml$/, '-e2e.xml')].filter((f) => existsSync(f));
      if (!reports.length) return done(fail(`the test run exited with ${code} and wrote no results: ${log.trim().split('\n').slice(-6).join(' | ')}`));
      const files = new Set<string>();
      const cases: JunitCase[] = [];
      for (const r of reports) {
        const parsed = readJunit(readFileSync(r, 'utf8'), cwd);
        for (const f of parsed.files) files.add(f);
        cases.push(...parsed.cases);
      }
      const failures = cases.filter((c) => c.failed).map((c) => `${c.file} › ${c.name}`);
      const ranTests = cases.length;
      const missing = tests.filter((t) => !files.has(t));
      if (missing.length) return done(fail(`no results for ${missing.join(', ')}`));
      if (ranTests === 0 && failures.length === 0) return done(fail('no tests ran'));
      if (code !== 0 && failures.length === 0) return done(fail(`the test run exited with ${code} without a failed test: ${log.trim().split('\n').slice(-6).join(' | ')}`));
      done({ completed: true, passed: code === 0 && failures.length === 0, failures, ranTests, detail: '', durationMs });
    };
    child.on('error', (e) => finish(null, e));
    child.on('close', (code) => finish(code));
  });
}

/**
 * Runs tasks at most `limit` at a time. A task starts when it is `ready`;
 * among ready tasks the earliest listed starts first. Resolves when all ran.
 */
async function schedule(tasks: { ready: () => boolean; run: () => Promise<void> }[], limit: number): Promise<void> {
  const waiting = [...tasks];
  let running = 0;
  await new Promise<void>((resolve, reject) => {
    const next = (): void => {
      while (running < limit) {
        const i = waiting.findIndex((t) => t.ready());
        if (i < 0) break;
        const [task] = waiting.splice(i, 1);
        running++;
        task!.run().then(() => {
          running--;
          next();
        }, reject);
      }
      if (running === 0 && waiting.length === 0) resolve();
      else if (running === 0) reject(new Error(`${waiting.length} task(s) can never start`));
    };
    next();
  });
}

/**
 * How long each mutant took last time, kept beside the results (and kept when
 * the results are deleted), to start the slowest work first.
 */
const durationsPath = join(dirname(jsonPath), '.mutation-durations.json');
function previousDurations(): Map<string, number> {
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(durationsPath, 'utf8')) as Record<string, number>));
  } catch {
    return new Map();
  }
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
  // Every browser the test runs start is found and stopped at the end (verification/browser-scope.ts).
  // Loaded here, not at the top: --check (above) must work on a copy holding only the catalogue's files.
  const { describeLeaks, openScope, outerTmpdir } = await import('../browser-scope.ts');
  const { prebuildVariants } = await import('../e2e/variant-cache.ts');
  const scope = openScope('mutations');
  const work = realpathSync(mkdtempSync(join(outerTmpdir(), 'yomorai-mutations-')));
  let leaks: string | null = null;
  const cleanup = (): void => {
    for (const pid of running) killGroup(pid);
    const left = scope.close();
    if (left.length) leaks = describeLeaks(left);
    if (!keep) rmSync(work, { recursive: true, force: true });
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    const base = join(work, 'baseline');
    say(`Snapshot of ${root}\n      -> ${base}`);
    snapshot(base);
    // Every sample variant, once, before any test run (the runs inherit that they are built).
    const built = await prebuildVariants();
    if (built.length) say(`Built sample variants: ${built.join(', ')}`);

    // A snapshot taken while a colleague was mid-edit may differ from what was checked above.
    for (const m of selected) applyMutation(readFileSync(join(base, m.file), 'utf8'), m);

    // 1. Unmutated: every listed test file must pass, or a later failure proves nothing.
    const files = [...new Set(selected.flatMap((m) => m.tests))].sort();
    say(`Baseline: ${files.length} test file(s) on the unmutated copy; ${selected.length} mutations; ${concurrency} at a time`);
    const baseline = new Map<string, TestRun>();
    const runBaseline = async (file: string): Promise<void> => {
      const run = await runTests(base, [file], `baseline-${slug(file)}`);
      baseline.set(file, run);
      say(`  ${run.passed ? 'pass ' : 'FAIL '} ${file} (${run.ranTests} tests, ${(run.durationMs / 1000).toFixed(1)}s)${run.passed ? '' : ` ${run.detail || run.failures.slice(0, 3).join('; ')}`}`);
    };

    // 2. One copy per mutation, started once its own tests have passed unmutated.
    const results = new Array<Result>(selected.length);
    const runMutant = async (m: Mutation): Promise<Result> => {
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
        cpSync(base, dir, { recursive: true, verbatimSymlinks: true, filter: (src) => !/\.mutation-result-.*\.(json|xml)$/.test(src) });
        const target = join(dir, m.file);
        writeFileSync(target, applyMutation(readFileSync(target, 'utf8'), m));
        const run = await runTests(dir, m.tests, `mutant-${m.name}`);
        if (!run.completed) return result('error', run.detail, [], run.durationMs);
        if (run.passed) return result('survived', `all ${run.ranTests} tests in ${m.tests.join(', ')} still pass`, [], run.durationMs);
        return result('killed', '', run.failures, run.durationMs);
      } catch (error) {
        return result('error', (error as Error).message);
      } finally {
        if (!keep) rmSync(dir, { recursive: true, force: true });
      }
    };

    // Longest first: a mutant's previous duration; a test file's, the longest mutant that runs it.
    const took = previousDurations();
    const fileCost = (f: string): number => Math.max(0, ...selected.filter((m) => m.tests.includes(f)).map((m) => took.get(m.name) ?? 0));
    const byCost = <T>(items: T[], cost: (t: T) => number): T[] =>
      items
        .map((t, i) => ({ t, i, c: cost(t) }))
        .sort((a, b) => b.c - a.c || a.i - b.i)
        .map((x) => x.t);
    await schedule(
      [
        ...byCost(files, fileCost).map((file) => ({ ready: () => true, run: () => runBaseline(file) })),
        ...byCost(selected, (m) => took.get(m.name) ?? 0).map((m) => ({
          ready: () => m.tests.every((t) => baseline.has(t)),
          run: async () => void (results[selected.indexOf(m)] = await runMutant(m)),
        })),
      ],
      concurrency,
    );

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
    const durations = Object.fromEntries([...previousDurations(), ...results.filter((r) => r.durationMs > 0).map((r) => [r.name, r.durationMs] as const)]);
    writeFileSync(durationsPath, JSON.stringify(durations, null, 2) + '\n');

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
    const code = count('survived') + count('error') === 0 ? 0 : 1;
    cleanup();
    if (leaks) {
      process.stderr.write(leaks + '\n');
      return 1;
    }
    return code;
  } finally {
    cleanup();
  }
}

// Guard against a stray temp directory when statSync on the root fails early.
if (!statSync(root).isDirectory()) throw new Error(`not a directory: ${root}`);
main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`mutation run failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(2);
  },
);
