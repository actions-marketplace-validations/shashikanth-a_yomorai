import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRegistry, checkTraceability, idsIn, readRegistry, registryPath, renderRegistry, scanTestTags, type RegistryEntry } from './lib.ts';
import { buildReport, parseJUnit, renderMarkdown, requirementStatus, type Evidence, type TlcResult } from './status.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

const entry = (over: Partial<RegistryEntry>): RegistryEntry => ({
  id: 'LIFE-007',
  title: 'Stale results never publish',
  capability: 'review-lifecycle',
  critical: true,
  statement: '',
  spec: '',
  acceptance: [],
  methods: ['acceptance'],
  artifacts: [],
  tasks: [],
  ...over,
});

const tlcOk: TlcResult[] = [
  { model: 'execution', config: 'MC.cfg', expected: 'pass', result: 'pass', checks: ['NoPublishWhenStale'], states: 10, detail: '' },
  { model: 'execution', config: 'MC_bug.cfg', expected: 'violated', result: 'violated', checks: ['NoPublishWhenStale'], states: 5, detail: 'Invariant X is violated' },
];

describe('requirements registry', () => {
  it('[VERIFY-001] the committed registry is exactly what the specs generate', () => {
    expect(readFileSync(registryPath(root), 'utf8')).toBe(renderRegistry(buildRegistry(root)));
  });

  it('[VERIFY-001] every requirement has a statement, an acceptance condition, methods, artifacts and a task', () => {
    const registry = readRegistry(root);
    expect(registry.count).toBe(registry.requirements.length);
    for (const r of registry.requirements) {
      expect(r.statement.length, r.id).toBeGreaterThan(20);
      expect(r.acceptance.length, r.id).toBeGreaterThan(0);
      expect(r.methods.length, r.id).toBeGreaterThan(0);
      expect(r.artifacts.length, r.id).toBe(r.methods.length);
      expect(r.tasks.length, r.id).toBeGreaterThan(0);
    }
  });

  it('[VERIFY-001] the real repository passes the traceability check', () => {
    const registry = buildRegistry(root);
    const problems = checkTraceability({
      specIds: registry.requirements.map((r) => r.id),
      registryIds: readRegistry(root).requirements.map((r) => r.id),
      testTags: scanTestTags(root),
    });
    expect(problems).toEqual([]);
  });

  it('[VERIFY-001] reports a spec requirement that is missing from the registry', () => {
    const problems = checkTraceability({ specIds: ['LIFE-001', 'LIFE-099'], registryIds: ['LIFE-001'], testTags: [] });
    expect(problems).toEqual([expect.objectContaining({ kind: 'missing_from_registry', id: 'LIFE-099' })]);
  });

  it('[VERIFY-001] reports a registry entry that is missing from the specs', () => {
    const problems = checkTraceability({ specIds: ['LIFE-001'], registryIds: ['LIFE-001', 'GONE-001'], testTags: [] });
    expect(problems).toEqual([expect.objectContaining({ kind: 'missing_from_specs', id: 'GONE-001' })]);
  });

  it('[VERIFY-001] reports a test tagged with an unknown requirement', () => {
    const problems = checkTraceability({
      specIds: ['LIFE-001'],
      registryIds: ['LIFE-001'],
      testTags: [{ id: 'NOPE-123', file: 'a.test.ts', line: 3, title: '[NOPE-123] x' }],
    });
    expect(problems).toEqual([expect.objectContaining({ kind: 'unknown_test_tag', id: 'NOPE-123' })]);
  });

  it('expands ranges and wildcards in task references', () => {
    expect(idsIn('[CLASS-001..003, LIFE-*]', ['LIFE-001', 'LIFE-002', 'GH-001']).sort()).toEqual(['CLASS-001', 'CLASS-002', 'CLASS-003', 'LIFE-001', 'LIFE-002']);
  });
});

describe('requirement status', () => {
  const none: Evidence = { tests: null, tlc: null, mutations: null };

  it('[VERIFY-002] is unverified when no CI evidence exists, whatever code exists', () => {
    expect(requirementStatus(entry({}), none).status).toBe('unverified');
  });

  it('[VERIFY-002] is unverified when the only tagged test was skipped', () => {
    const tests = [{ file: 'packages/core/src/x.test.ts', title: '[LIFE-007] no stale publish', outcome: 'skipped' as const }];
    const s = requirementStatus(entry({}), { ...none, tests });
    expect(s.status).toBe('unverified');
    expect(s.methods[0]!.reason).toContain('skipped');
  });

  it('[VERIFY-002] is verified only when every required kind of evidence passed', () => {
    const req = entry({ methods: ['acceptance', 'model', 'property', 'mutation'] });
    const tests = [
      { file: 'packages/core/src/x.test.ts', title: '[LIFE-007] no stale publish', outcome: 'passed' as const },
      { file: 'verification/model-based/execution.conformance.test.ts', title: '[LIFE-004, LIFE-007] conforms', outcome: 'passed' as const },
    ];
    const mutations = [{ name: 'allow-stale-publish', killed: true }];
    expect(requirementStatus(req, { tests, tlc: tlcOk, mutations }).status).toBe('verified');
    expect(requirementStatus(req, { tests, tlc: tlcOk, mutations: null }).status).toBe('partially_verified');
    expect(requirementStatus(req, { tests: [tests[0]!], tlc: tlcOk, mutations }).status).toBe('partially_verified');
  });

  it('[VERIFY-002] is failing when a tagged test fails', () => {
    const tests = [{ file: 'packages/core/src/x.test.ts', title: '[LIFE-007] no stale publish', outcome: 'failed' as const }];
    expect(requirementStatus(entry({}), { ...none, tests }).status).toBe('failing');
  });

  it('[VERIFY-005] is failing when its critical mutation survives', () => {
    const req = entry({ methods: ['mutation'] });
    expect(requirementStatus(req, { ...none, mutations: [{ name: 'allow-stale-publish', killed: false }] }).status).toBe('failing');
  });

  it('[VERIFY-003] does not count a model whose planted bug went undetected', () => {
    const req = entry({ methods: ['model'] });
    const weak = [tlcOk[0]!, { ...tlcOk[1]!, result: 'pass' as const }];
    expect(requirementStatus(req, { ...none, tlc: weak }).status).not.toBe('verified');
    expect(requirementStatus(req, { ...none, tlc: tlcOk }).status).toBe('verified');
  });

  it('[VERIFY-003] counts a property checked by another passing configuration of the model, and fails when that one fails', () => {
    // BROWSER-009 lists RunningEventuallyEnds, which isolation checks in MC_live.cfg, not MC.cfg.
    const req = { ...entry({ methods: ['model'] }), id: 'BROWSER-009' };
    const iso = (config: string, expected: 'pass' | 'violated', result: 'pass' | 'violated' | 'error', checks: string[]): TlcResult => ({
      model: 'isolation',
      config,
      expected,
      result,
      checks,
      states: 10,
      detail: '',
    });
    const invariants = iso('MC.cfg', 'pass', 'pass', ['ContextSingleOwner', 'ContextDestroyedOnEnd']);
    const bug = iso('MC_bug.cfg', 'violated', 'violated', ['ContextSingleOwner']);
    const live = iso('MC_live.cfg', 'pass', 'pass', ['RunningEventuallyEnds']);
    expect(requirementStatus(req, { ...none, tlc: [invariants, bug, live] }).status).toBe('verified');
    expect(requirementStatus(req, { ...none, tlc: [invariants, bug] }).status).not.toBe('verified');
    expect(requirementStatus(req, { ...none, tlc: [invariants, bug, { ...live, result: 'violated' }] }).status).toBe('failing');
  });

  it('reads JUnit output', () => {
    const xml = `<testsuites><testsuite name="a"><testcase classname="packages/core/src/x.test.ts" name="[LIFE-007] ok &amp; fine" time="0.1"/>
      <testcase classname="packages/core/src/x.test.ts" name="bad"><failure message="x"/></testcase>
      <testcase classname="packages/core/src/x.test.ts" name="skip"><skipped/></testcase></testsuite></testsuites>`;
    expect(parseJUnit(xml).map((t) => t.outcome)).toEqual(['passed', 'failed', 'skipped']);
    expect(parseJUnit(xml)[0]!.title).toBe('[LIFE-007] ok & fine');
  });
});

describe('release verification report', () => {
  it('[VERIFY-006, VERIFY-007] blocks the release while a critical requirement is not verified', () => {
    const registry = { count: 2, critical: 1, requirements: [entry({}), entry({ id: 'GH-002', critical: false, title: 'Comment' })] };
    const blocked = buildReport(registry, { tests: [], tlc: null, mutations: null }, { now: 'now', commit: null });
    expect(blocked.releasable).toBe(false);
    expect(blocked.blockers).toContain('LIFE-007 (critical) is unverified');
    const md = renderMarkdown(blocked);
    expect(md).toContain('Release gate: BLOCKED');
    expect(md).toContain('evidence, not proof');
    expect(md).toContain('Requirements with insufficient evidence');

    const tests = [{ file: 'packages/core/src/x.test.ts', title: '[LIFE-007] ok', outcome: 'passed' as const }];
    const ok = buildReport(registry, { tests, tlc: null, mutations: null }, { now: 'now', commit: 'abc' });
    expect(ok.releasable).toBe(true);
    expect(ok.totals.criticalVerified).toBe(1);
  });
});

describe('TLC runner', () => {
  it('[VERIFY-003] passes a correct model and reports a planted invariant violation', () => {
    const report = join(mkdtempSync(join(tmpdir(), 'tlc-')), 'tlc.json');
    const r = spawnSync('bash', [join(root, 'formal', 'run-tlc.sh')], {
      encoding: 'utf8',
      env: { ...process.env, TLC_MODELS: 'selftest:Trivial', TLC_REPORT: report },
    });
    expect(r.stdout + r.stderr).toContain('ok');
    expect(r.status).toBe(0);
    const results = JSON.parse(readFileSync(report, 'utf8')) as TlcResult[];
    expect(results.map((x) => [x.config, x.result])).toEqual([
      ['MC.cfg', 'pass'],
      ['MC_bug.cfg', 'violated'],
    ]);
    expect(results[1]!.detail).toContain('Bounded');
  }, 120_000);
});
