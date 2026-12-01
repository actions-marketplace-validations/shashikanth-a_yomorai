/**
 * Release gate (VERIFY-007).
 *
 *   pnpm release:check                   judge the evidence in verification/reports
 *   pnpm release:check --reports <dir>   judge the evidence in another directory
 *   pnpm release:check --write           also write verification.{md,json} into that directory
 *   pnpm release:check --shards e2e=3    the e2e results must come as three shard files
 *
 * Exits 0 only when every critical requirement is `verified`, no requirement
 * is failing, every named critical mutation was run and killed, and no test
 * carries an unknown requirement tag. Missing evidence never counts as a pass.
 *
 * Inputs (the same files verification/traceability/report.ts reads):
 *   junit*.xml       test results of every test project; a project split across
 *                    parallel jobs writes junit-<suite>-shard-<n>-of-<m>.xml per job,
 *                    and every one of the m files must be present (VERIFY-014)
 *   tlc.json         model checking results
 *   mutations.json   critical mutation results
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistry, scanTestTags } from '../verification/traceability/lib.ts';
import { MUTATION } from '../verification/traceability/plan.ts';
import { buildReport, parseJUnit, renderMarkdown, type Evidence, type MutationResult, type Report, type TestResult, type TlcResult } from '../verification/traceability/status.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

export interface JUnitFile {
  /** File name within the reports directory, e.g. junit-e2e-shard-2-of-3.xml. */
  name: string;
  tests: TestResult[];
}

export function readJUnitFiles(dir: string): JUnitFile[] {
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /^junit.*\.xml$/.test(f))
        .sort()
    : [];
  return names.map((name) => ({ name, tests: parseJUnit(readFileSync(join(dir, name), 'utf8'), root) }));
}

export function readEvidence(dir: string): Evidence {
  const readJson = <T>(name: string): T | null => (existsSync(join(dir, name)) ? (JSON.parse(readFileSync(join(dir, name), 'utf8')) as T) : null);
  const junit = readJUnitFiles(dir);
  return {
    tests: junit.length ? junit.flatMap((f) => f.tests) : null,
    tlc: readJson<TlcResult[]>('tlc.json'),
    mutations: readJson<MutationResult[]>('mutations.json'),
  };
}

const SHARD_FILE = /^junit-(.+)-shard-(\d+)-of-(\d+)\.xml$/;
const shardFile = (suite: string, n: number, m: number) => `junit-${suite}-shard-${n}-of-${m}.xml`;
const MAX_LISTED_DUPLICATES = 20;

/**
 * Shard evidence (VERIFY-014). A test project split across parallel jobs
 * writes one junit-<suite>-shard-<n>-of-<m>.xml per job. The results count
 * only when they are complete and disjoint:
 *   - every shard 1..m of a suite is present, and all agree on m;
 *   - no shard file is empty;
 *   - no test case (same file and title) appears in more than one shard file.
 * `expected` names suites that must arrive sharded (e.g. { e2e: 3 }), so a
 * suite whose shard files are all missing is caught too.
 */
export function shardBlockers(files: JUnitFile[], expected: Record<string, number> = {}): string[] {
  const blockers: string[] = [];
  const bySuite = new Map<string, { n: number; m: number; file: JUnitFile }[]>();
  for (const file of files) {
    const match = SHARD_FILE.exec(file.name);
    if (!match) continue;
    const suite = match[1]!;
    const list = bySuite.get(suite) ?? [];
    list.push({ n: Number(match[2]), m: Number(match[3]), file });
    bySuite.set(suite, list);
  }

  for (const [suite, count] of Object.entries(expected)) {
    if (bySuite.has(suite)) continue;
    for (let n = 1; n <= count; n++) blockers.push(`missing shard result file ${shardFile(suite, n, count)} (no results of the ${suite} tests)`);
  }

  for (const [suite, shards] of [...bySuite].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const totals = [...new Set(shards.map((s) => s.m))].sort((a, b) => a - b);
    const want = expected[suite];
    if (totals.length > 1) blockers.push(`shard result files of ${suite} disagree on the number of shards (${totals.join(', ')})`);
    if (want !== undefined && !(totals.length === 1 && totals[0] === want)) blockers.push(`${suite} must arrive as ${want} shard result files; found shards of ${totals.join(', ')}`);
    for (const m of new Set([...totals, ...(want !== undefined ? [want] : [])])) {
      for (let n = 1; n <= m; n++) {
        if (!shards.some((s) => s.m === m && s.n === n)) blockers.push(`missing shard result file ${shardFile(suite, n, m)}`);
      }
    }
    for (const s of shards) {
      if (s.n < 1 || s.n > s.m) blockers.push(`shard result file ${s.file.name} names a shard outside 1..${s.m}`);
      if (s.file.tests.length === 0) blockers.push(`shard result file ${s.file.name} has no test cases`);
    }

    // Every test runs in exactly one shard.
    const seen = new Map<string, { file: string; title: string; in: string[] }>();
    for (const s of shards) {
      for (const t of s.file.tests) {
        const key = t.file + '\0' + t.title;
        const entry = seen.get(key) ?? { file: t.file, title: t.title, in: [] };
        if (!entry.in.includes(s.file.name)) entry.in.push(s.file.name);
        seen.set(key, entry);
      }
    }
    const duplicated = [...seen.values()].filter((e) => e.in.length > 1);
    for (const e of duplicated.slice(0, MAX_LISTED_DUPLICATES)) blockers.push(`test "${e.title}" in ${e.file} appears in more than one shard result file (${e.in.join(', ')})`);
    if (duplicated.length > MAX_LISTED_DUPLICATES) blockers.push(`${duplicated.length - MAX_LISTED_DUPLICATES} more test(s) of ${suite} appear in more than one shard result file`);
  }
  return blockers;
}

/** Parses `--shards e2e=3[,other=2]` (the flag may repeat). */
export function parseShardExpectations(argv: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  argv.forEach((arg, i) => {
    if (arg !== '--shards') return;
    const value = argv[i + 1];
    if (!value) throw new Error('--shards needs <suite>=<count>');
    for (const part of value.split(',')) {
      const m = /^([a-z0-9][a-z0-9-]*)=([1-9]\d*)$/.exec(part.trim());
      if (!m) throw new Error(`--shards: expected <suite>=<count>, got "${part}"`);
      out[m[1]!] = Number(m[2]);
    }
  });
  return out;
}

/** Everything that blocks a release, most specific first. Empty means the gate passes. */
export function releaseBlockers(report: Report, evidence: Evidence, shards: string[] = []): string[] {
  const blockers: string[] = [];
  if (evidence.tests === null) blockers.push('no test results (junit*.xml) were available');
  blockers.push(...shards);
  if (evidence.tlc === null) blockers.push('no model checking results (tlc.json) were available');
  if (evidence.mutations === null) blockers.push('no critical mutation results (mutations.json) were available');
  else {
    for (const name of new Set(Object.values(MUTATION))) {
      if (!evidence.mutations.some((m) => m.name === name)) blockers.push(`critical mutation ${name} was not run`);
    }
  }
  for (const t of evidence.tlc ?? []) {
    if (t.result !== t.expected) blockers.push(`TLC ${t.model}/${t.config}: expected ${t.expected}, got ${t.result}${t.detail ? ` (${t.detail})` : ''}`);
  }
  // Critical requirements not verified, failing requirements, surviving mutations.
  for (const b of report.blockers) {
    const id = /^([A-Z]+-\d{3}) /.exec(b)?.[1];
    const req = id ? report.requirements.find((r) => r.id === id) : undefined;
    const missing = req?.methods
      .filter((m) => !m.satisfied)
      .map((m) => `${m.method}: ${m.reason}`)
      .join('; ');
    blockers.push(missing ? `${b} — ${missing}` : b);
  }
  for (const t of report.unknownTags) blockers.push(`test tagged with unknown requirement ${t}`);
  return blockers;
}

function main(): number {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--reports');
  const given = at >= 0 ? argv[at + 1] : undefined;
  if (at >= 0 && !given) {
    console.error('--reports needs a directory');
    return 2;
  }
  const dir = given ? (isAbsolute(given) ? given : resolve(process.cwd(), given)) : join(root, 'verification', 'reports');
  if (!existsSync(dir)) {
    console.error(`release gate: BLOCKED — reports directory does not exist: ${dir}`);
    return 1;
  }

  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    commit = null;
  }

  let expectedShards: Record<string, number>;
  try {
    expectedShards = parseShardExpectations(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const evidence = readEvidence(dir);
  const report = buildReport(buildRegistry(root), evidence, { now: new Date().toISOString(), commit, testTags: scanTestTags(root) });
  const blockers = releaseBlockers(report, evidence, shardBlockers(readJUnitFiles(dir), expectedShards));
  report.blockers = blockers;
  report.releasable = blockers.length === 0;

  if (argv.includes('--write')) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'verification.json'), JSON.stringify(report, null, 2));
    writeFileSync(join(dir, 'verification.md'), renderMarkdown(report));
  }

  const t = report.totals;
  console.log(`evidence: ${dir}`);
  console.log(
    `requirements ${t.requirements}: verified ${t.verified}, partially verified ${t.partially_verified}, unverified ${t.unverified}, failing ${t.failing}; critical verified ${t.criticalVerified}/${t.critical}`,
  );
  const killed = (evidence.mutations ?? []).filter((m) => m.killed).length;
  console.log(`critical mutations killed: ${killed}/${new Set(Object.values(MUTATION)).size}`);
  if (blockers.length === 0) {
    console.log('release gate: PASS');
    return 0;
  }
  console.error(`release gate: BLOCKED (${blockers.length} blocker${blockers.length === 1 ? '' : 's'})`);
  for (const b of blockers) console.error(`  - ${b}`);
  return 1;
}

// Run only as a script; the tests import the helpers above.
const invokedDirectly = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invokedDirectly) process.exit(main());
