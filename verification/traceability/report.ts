/**
 * Release verification report (VERIFY-002, VERIFY-006, VERIFY-007).
 *
 *   pnpm verify:report            write verification/reports/verification.{md,json}
 *   pnpm verify:report --gate     also exit 1 unless the release gate passes
 *
 * Inputs, all produced by CI jobs and all optional (a missing input counts as
 * no evidence, never as a pass):
 *   verification/reports/junit*.xml       test results
 *   verification/reports/tlc.json         model checking results
 *   verification/reports/mutations.json   critical mutation results
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistry, scanTestTags } from './lib.ts';
import { buildReport, parseJUnit, renderMarkdown, type Evidence } from './status.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dir = join(root, 'verification', 'reports');
mkdirSync(dir, { recursive: true });

const readJson = <T>(name: string): T | null => (existsSync(join(dir, name)) ? (JSON.parse(readFileSync(join(dir, name), 'utf8')) as T) : null);

const junitFiles = readdirSync(dir).filter((f) => /^junit.*\.xml$/.test(f));
const evidence: Evidence = {
  tests: junitFiles.length ? junitFiles.flatMap((f) => parseJUnit(readFileSync(join(dir, f), 'utf8'), root)) : null,
  tlc: readJson('tlc.json'),
  mutations: readJson('mutations.json'),
};

let commit: string | null = null;
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch {
  commit = null;
}

const report = buildReport(buildRegistry(root), evidence, {
  now: new Date().toISOString(),
  commit,
  testTags: scanTestTags(root),
});
writeFileSync(join(dir, 'verification.json'), JSON.stringify(report, null, 2));
writeFileSync(join(dir, 'verification.md'), renderMarkdown(report));

const t = report.totals;
console.log(
  `requirements ${t.requirements}: verified ${t.verified}, partial ${t.partially_verified}, unverified ${t.unverified}, failing ${t.failing}; critical verified ${t.criticalVerified}/${t.critical}`,
);
console.log(`release gate: ${report.releasable ? 'PASS' : `BLOCKED (${report.blockers.length} blockers)`}`);
if (process.argv.includes('--gate') && !report.releasable) {
  for (const b of report.blockers.slice(0, 40)) console.error(`  ${b}`);
  process.exit(1);
}
