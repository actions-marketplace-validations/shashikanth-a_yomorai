/**
 * Release gate (VERIFY-007).
 *
 *   pnpm release:check                   judge the evidence in verification/reports
 *   pnpm release:check --reports <dir>   judge the evidence in another directory
 *   pnpm release:check --write           also write verification.{md,json} into that directory
 *
 * Exits 0 only when every critical requirement is `verified`, no requirement
 * is failing, every named critical mutation was run and killed, and no test
 * carries an unknown requirement tag. Missing evidence never counts as a pass.
 *
 * Inputs (the same files verification/traceability/report.ts reads):
 *   junit*.xml       test results of every test project
 *   tlc.json         model checking results
 *   mutations.json   critical mutation results
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistry, scanTestTags } from '../verification/traceability/lib.ts';
import { MUTATION } from '../verification/traceability/plan.ts';
import { buildReport, parseJUnit, renderMarkdown, type Evidence, type MutationResult, type Report, type TlcResult } from '../verification/traceability/status.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

export function readEvidence(dir: string): Evidence {
  const readJson = <T>(name: string): T | null => (existsSync(join(dir, name)) ? (JSON.parse(readFileSync(join(dir, name), 'utf8')) as T) : null);
  const junit = existsSync(dir) ? readdirSync(dir).filter((f) => /^junit.*\.xml$/.test(f)).sort() : [];
  return {
    tests: junit.length ? junit.flatMap((f) => parseJUnit(readFileSync(join(dir, f), 'utf8'), root)) : null,
    tlc: readJson<TlcResult[]>('tlc.json'),
    mutations: readJson<MutationResult[]>('mutations.json'),
  };
}

/** Everything that blocks a release, most specific first. Empty means the gate passes. */
export function releaseBlockers(report: Report, evidence: Evidence): string[] {
  const blockers: string[] = [];
  if (evidence.tests === null) blockers.push('no test results (junit*.xml) were available');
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
    const missing = req?.methods.filter((m) => !m.satisfied).map((m) => `${m.method}: ${m.reason}`).join('; ');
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

  const evidence = readEvidence(dir);
  const report = buildReport(buildRegistry(root), evidence, { now: new Date().toISOString(), commit, testTags: scanTestTags(root) });
  const blockers = releaseBlockers(report, evidence);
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

process.exit(main());
