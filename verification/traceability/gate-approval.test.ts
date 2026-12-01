/**
 * VERIFY-008: the pre-implementation gate. The approval record must name who
 * approved, when, and the commit; every artifact it lists must exist at its
 * documented path, both now and at the approved commit; and the formal models
 * as they were at that commit must pass TLC (and their planted bugs fail).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TlcResult } from './status.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const record = readFileSync(join(root, 'docs/gate-approval.md'), 'utf8');

/** Rows of the first Markdown table that follows `heading` (or the first table). */
function table(after: string): [string, string][] {
  const start = record.indexOf(after);
  const lines = record.slice(start).split('\n');
  const rows: [string, string][] = [];
  let inTable = false;
  for (const line of lines) {
    if (/^\|.*\|$/.test(line.trim())) {
      inTable = true;
      const cells = line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c))) continue;
      rows.push([cells[0]!, cells[1]!]);
    } else if (inTable) break;
  }
  return rows.slice(1); // drop the header row
}

const facts = Object.fromEntries(table('# Pre-implementation gate approval'));
const artifacts = table('Artifacts covered').map(([name, cell]) => [name, cell.replace(/`/g, '')] as const);
const commit = (facts['Approved commit'] ?? '').replace(/`/g, '');

const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
const history = git('cat-file', '-e', `${commit}^{commit}`).status === 0;

/** What the gate requires (VERIFY-008), and the artifact name the record uses for it. */
const REQUIRED = ['Proposal', 'Requirements', 'Architecture, data model, verification plan, milestones', 'Threat model', 'Initial TLA+ models (TLC passing)', 'Requirements registry'];

describe('pre-implementation gate', () => {
  it('[VERIFY-008] the approval is recorded with approver, date, form and a full commit SHA', () => {
    expect(facts['Approved by']).toBeTruthy();
    expect(facts['Date']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(facts['Form of approval']!.length).toBeGreaterThan(10);
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    const tasks = readFileSync(join(root, 'openspec/changes/yomorai-v0-0-1/tasks.md'), 'utf8');
    const group1 = tasks.split('## 1.')[1]!.split('\n## ')[0]!;
    const items = group1.split('\n').filter((l) => /^- \[[ x]\] 1\.\d+ /.test(l));
    expect(items.length).toBeGreaterThanOrEqual(11);
    expect(
      items.filter((l) => !l.startsWith('- [x]')),
      'unchecked gate tasks',
    ).toEqual([]);
    expect(group1).toMatch(/1\.11 .*docs\/gate-approval\.md.*\[VERIFY-008\]/);
  });

  it('[VERIFY-008] every required artifact is listed and exists at its documented path', () => {
    const names = artifacts.map(([n]) => n);
    for (const required of REQUIRED) expect(names, required).toContain(required);
    for (const [name, path] of artifacts) expect(existsSync(join(root, path)), `${name}: ${path}`).toBe(true);
    // The models directory holds a passing and a planted-bug configuration for every model.
    const formalPath = artifacts.find(([n]) => n.startsWith('Initial TLA+ models'))![1];
    for (const model of ['approval', 'execution', 'budget', 'isolation', 'classification']) {
      for (const f of ['MC.cfg', 'MC_bug.cfg']) expect(existsSync(join(root, formalPath, model, f)), `${model}/${f}`).toBe(true);
    }
  });

  // A shallow clone does not have the approved commit; the test is then skipped, which the release report counts as missing evidence.
  it.skipIf(!history)('[VERIFY-008] every listed artifact existed at the approved commit, which is an ancestor of the current tree', () => {
    for (const [name, path] of artifacts) expect(git('cat-file', '-e', `${commit}:${path.replace(/\/$/, '')}`).status, `${name}: ${path} at ${commit}`).toBe(0);
    expect(git('merge-base', '--is-ancestor', commit, 'HEAD').status).toBe(0);
  });

  it.skipIf(!history)(
    '[VERIFY-008] the initial models at the approved commit pass TLC and every planted bug yields a counterexample',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'yomorai-gate-models-'));
      try {
        const archive = execFileSync('git', ['archive', '--format=tar', commit, 'formal'], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
        const untar = spawnSync('tar', ['-x', '-C', dir], { input: archive });
        expect(untar.status).toBe(0);
        // Today's runner (which writes machine-readable results) and the checksummed TLC jar, on the models as approved.
        copyFileSync(join(root, 'formal/run-tlc.sh'), join(dir, 'formal/run-tlc.sh'));
        mkdirSync(join(dir, 'formal/.tools'), { recursive: true });
        // Without a local copy the runner downloads the jar itself and verifies its checksum.
        if (existsSync(join(root, 'formal/.tools/tla2tools.jar'))) symlinkSync(join(root, 'formal/.tools/tla2tools.jar'), join(dir, 'formal/.tools/tla2tools.jar'));
        const report = join(dir, 'tlc.json');
        const r = spawnSync('bash', [join(dir, 'formal/run-tlc.sh')], { encoding: 'utf8', timeout: 540_000, env: { ...process.env, TLC_REPORT: report } });
        expect(r.status, r.stdout + r.stderr).toBe(0);
        const results = JSON.parse(readFileSync(report, 'utf8')) as TlcResult[];
        expect(new Set(results.map((x) => x.model))).toEqual(new Set(['approval', 'execution', 'budget', 'isolation', 'classification']));
        for (const x of results) {
          expect(x.result, `${x.model}/${x.config}`).toBe(x.expected);
          expect(x.states, `${x.model}/${x.config}`).toBeGreaterThan(0);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    600_000,
  );
});
