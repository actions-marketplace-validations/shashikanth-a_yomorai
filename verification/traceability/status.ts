import { MODEL, MUTATION, type Method } from './plan.ts';
import { methodForFile, type Registry, type RegistryEntry, type TestTag } from './lib.ts';

export type Status = 'verified' | 'partially_verified' | 'unverified' | 'failing';
export type TestOutcome = 'passed' | 'failed' | 'skipped';

export interface TestResult {
  file: string;
  title: string;
  outcome: TestOutcome;
}

export interface TlcResult {
  model: string;
  config: string;
  expected: 'pass' | 'violated';
  result: 'pass' | 'violated' | 'error';
  checks: string[];
  states: number | null;
  detail: string;
}

export interface MutationResult {
  name: string;
  killed: boolean;
}

export interface Evidence {
  /** null means the corresponding CI output was not available at all. */
  tests: TestResult[] | null;
  tlc: TlcResult[] | null;
  mutations: MutationResult[] | null;
}

export interface MethodStatus {
  method: Method;
  satisfied: boolean;
  failing: boolean;
  evidence: string[];
  reason: string;
}

export interface RequirementStatus {
  id: string;
  title: string;
  capability: string;
  critical: boolean;
  status: Status;
  methods: MethodStatus[];
}

const idsInTitle = (title: string): string[] => [...title.matchAll(/\[([A-Z]+-\d{3}(?:\s*,\s*[A-Z]+-\d{3})*)\]/g)].flatMap((m) => m[1]!.split(/\s*,\s*/));

function testMethod(req: RegistryEntry, method: Method, tests: TestResult[] | null): MethodStatus {
  if (tests === null) return { method, satisfied: false, failing: false, evidence: [], reason: 'no test results available' };
  const mine = tests.filter((t) => methodForFile(t.file) === method && idsInTitle(t.title).includes(req.id));
  const failed = mine.filter((t) => t.outcome === 'failed');
  const passed = mine.filter((t) => t.outcome === 'passed');
  const skipped = mine.filter((t) => t.outcome === 'skipped');
  const evidence = mine.map((t) => `${t.outcome}: ${t.file} › ${t.title}`);
  if (failed.length) return { method, satisfied: false, failing: true, evidence, reason: `${failed.length} tagged test(s) failed` };
  // A skipped test is not evidence; every tagged test of this kind must have run and passed.
  if (skipped.length) return { method, satisfied: false, failing: false, evidence, reason: `${skipped.length} tagged test(s) skipped` };
  if (!passed.length) return { method, satisfied: false, failing: false, evidence, reason: `no ${method} test tagged [${req.id}]` };
  return { method, satisfied: true, failing: false, evidence, reason: `${passed.length} tagged test(s) passed` };
}

function modelMethod(req: RegistryEntry, tlc: TlcResult[] | null): MethodStatus {
  const plan = MODEL[req.id]!;
  const method: Method = 'model';
  if (tlc === null) return { method, satisfied: false, failing: false, evidence: [], reason: 'no TLC results available' };
  // Every configuration expected to pass (MC.cfg, and MC_<name>.cfg for properties checked on another instance
  // of the model, such as liveness on a smaller one) must pass; together they must check every listed property.
  const mains = tlc.filter((r) => r.model === plan.model && r.expected === 'pass');
  // A model may have several planted-bug configurations (MC_bug.cfg, MC_bug_<name>.cfg); every one must fail.
  const bugs = tlc.filter((r) => r.model === plan.model && r.expected === 'violated');
  const evidence = [...mains, ...bugs].map((r) => `${r.model}/${r.config}: ${r.result} (${r.states ?? '?'} states)`);
  if (!mains.length) return { method, satisfied: false, failing: false, evidence, reason: `model ${plan.model} was not checked` };
  const failed = mains.find((r) => r.result !== 'pass');
  if (failed) return { method, satisfied: false, failing: true, evidence, reason: `TLC ${failed.config}: ${failed.detail || failed.result}` };
  const checked = new Set(mains.flatMap((r) => r.checks));
  const missing = plan.checks.filter((c) => !checked.has(c));
  if (missing.length) return { method, satisfied: false, failing: false, evidence, reason: `not checked by any passing configuration: ${missing.join(', ')}` };
  // The planted-bug configuration must fail, or the invariants prove nothing.
  const silent = bugs.filter((r) => r.result !== 'violated');
  if (!bugs.length || silent.length) {
    const which = silent.map((r) => r.config).join(', ');
    return { method, satisfied: false, failing: silent.length > 0, evidence, reason: `planted-bug configuration did not produce a counterexample${which ? `: ${which}` : ''}` };
  }
  return { method, satisfied: true, failing: false, evidence, reason: `TLC passed: ${plan.checks.join(', ')}` };
}

function mutationMethod(req: RegistryEntry, mutations: MutationResult[] | null): MethodStatus {
  const name = MUTATION[req.id]!;
  const method: Method = 'mutation';
  if (mutations === null) return { method, satisfied: false, failing: false, evidence: [], reason: 'no mutation results available' };
  const r = mutations.find((m) => m.name === name);
  if (!r) return { method, satisfied: false, failing: false, evidence: [], reason: `mutation ${name} was not run` };
  if (!r.killed) return { method, satisfied: false, failing: true, evidence: [`${name}: survived`], reason: `mutation ${name} survived` };
  return { method, satisfied: true, failing: false, evidence: [`${name}: killed`], reason: 'mutation killed' };
}

/**
 * VERIFY-002: status comes only from evidence produced by a CI run. Whether
 * implementation code exists is never consulted.
 */
export function requirementStatus(req: RegistryEntry, evidence: Evidence): RequirementStatus {
  const methods = req.methods.map((method) => {
    if (method === 'model') return modelMethod(req, evidence.tlc);
    if (method === 'mutation') return mutationMethod(req, evidence.mutations);
    return testMethod(req, method, evidence.tests);
  });
  let status: Status;
  if (methods.some((m) => m.failing)) status = 'failing';
  else if (methods.every((m) => m.satisfied)) status = 'verified';
  else if (methods.some((m) => m.satisfied)) status = 'partially_verified';
  else status = 'unverified';
  return { id: req.id, title: req.title, capability: req.capability, critical: req.critical, status, methods };
}

export interface Report {
  generatedAt: string;
  commit: string | null;
  totals: Record<Status, number> & { requirements: number; critical: number; criticalVerified: number };
  byMethod: Record<string, { required: number; satisfied: number }>;
  requirements: RequirementStatus[];
  tlc: TlcResult[] | null;
  mutations: MutationResult[] | null;
  unknownTags: string[];
  releasable: boolean;
  blockers: string[];
}

export function buildReport(registry: Registry, evidence: Evidence, opts: { now: string; commit: string | null; testTags?: TestTag[] }): Report {
  const requirements = registry.requirements.map((r) => requirementStatus(r, evidence));
  const count = (s: Status) => requirements.filter((r) => r.status === s).length;
  const byMethod: Report['byMethod'] = {};
  for (const r of requirements) {
    for (const m of r.methods) {
      const b = (byMethod[m.method] ??= { required: 0, satisfied: 0 });
      b.required++;
      if (m.satisfied) b.satisfied++;
    }
  }
  const known = new Set(registry.requirements.map((r) => r.id));
  const unknownTags = [...new Set((opts.testTags ?? []).filter((t) => !known.has(t.id)).map((t) => `${t.id} (${t.file}:${t.line})`))];
  const critical = requirements.filter((r) => r.critical);
  const blockers = [
    ...critical.filter((r) => r.status !== 'verified').map((r) => `${r.id} (critical) is ${r.status}`),
    ...requirements.filter((r) => !r.critical && r.status === 'failing').map((r) => `${r.id} is failing`),
    ...(evidence.mutations ?? []).filter((m) => !m.killed).map((m) => `critical mutation ${m.name} survived`),
  ];
  return {
    generatedAt: opts.now,
    commit: opts.commit,
    totals: {
      requirements: requirements.length,
      critical: critical.length,
      criticalVerified: critical.filter((r) => r.status === 'verified').length,
      verified: count('verified'),
      partially_verified: count('partially_verified'),
      unverified: count('unverified'),
      failing: count('failing'),
    },
    byMethod,
    requirements,
    tlc: evidence.tlc,
    mutations: evidence.mutations,
    unknownTags,
    releasable: blockers.length === 0,
    blockers,
  };
}

/** Minimal JUnit reader for Vitest and Playwright output. */
export function parseJUnit(xml: string, rootPrefix = ''): TestResult[] {
  const unescape = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const attr = (tag: string, name: string) => {
    const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
    return m ? unescape(m[1]!) : '';
  };
  const out: TestResult[] = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const head = m[1]!;
    const body = m[3] ?? '';
    let file = attr(head, 'file') || attr(head, 'classname');
    if (rootPrefix && file.startsWith(rootPrefix)) file = file.slice(rootPrefix.length);
    const outcome: TestOutcome = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    out.push({ file, title: attr(head, 'name'), outcome });
  }
  return out;
}

const pct = (a: number, b: number) => (b === 0 ? '—' : `${a}/${b}`);

export function renderMarkdown(r: Report): string {
  const L: string[] = [];
  L.push('# Release verification report', '');
  L.push(`Generated ${r.generatedAt}${r.commit ? ` for commit \`${r.commit}\`` : ''}.`, '');
  L.push('> Tests and bounded model checking are evidence, not proof. This report states what kind of evidence exists for each requirement, and where there is none.', '');
  L.push(`**Release gate: ${r.releasable ? 'PASS' : 'BLOCKED'}**`, '');
  if (r.blockers.length) {
    L.push('## Outstanding blockers', '');
    for (const b of r.blockers) L.push(`- ${b}`);
    L.push('');
  }
  L.push('## Summary', '');
  L.push('| | Count |', '|---|---|');
  L.push(`| Requirements | ${r.totals.requirements} |`);
  L.push(`| Verified | ${r.totals.verified} |`);
  L.push(`| Partially verified | ${r.totals.partially_verified} |`);
  L.push(`| Unverified | ${r.totals.unverified} |`);
  L.push(`| Failing | ${r.totals.failing} |`);
  L.push(`| Critical requirements verified | ${r.totals.criticalVerified}/${r.totals.critical} |`, '');
  L.push('## Evidence by kind', '');
  L.push('Four different things are reported separately and must not be confused:', '');
  L.push('- **Model correctness** (`model`): the protocol design keeps its invariants in every state TLC explored, within the bounds in `formal/README.md`. Says nothing about the code.');
  L.push('- **Implementation conformance** (`property`, `mutation`, `adversarial`, `acceptance`): tests drove the real code and it behaved as specified; planted defects were detected.');
  L.push('- **Integration evidence** (`integration`, `e2e`): the code worked against real adapters, recorded provider responses, or a real browser.');
  L.push(
    '- **Runtime assurance**: checks the running system performs on every review (approval re-validation, the production guard probe, evidence hash verification, the classification gate). These are requirements themselves and appear below like any other.',
    '',
  );
  L.push('| Evidence kind | Requirements satisfied / requiring it |', '|---|---|');
  for (const [m, v] of Object.entries(r.byMethod).sort()) L.push(`| ${m} | ${pct(v.satisfied, v.required)} |`);
  L.push('');
  if (r.tlc) {
    L.push('## Model checking (TLC)', '');
    L.push('| Model | Configuration | Expected | Result | Distinct states |', '|---|---|---|---|---|');
    for (const t of r.tlc) L.push(`| ${t.model} | ${t.config} | ${t.expected} | ${t.result}${t.detail ? ` — ${t.detail}` : ''} | ${t.states ?? '—'} |`);
    L.push('');
  } else L.push('## Model checking (TLC)', '', 'No TLC results were available to this report.', '');
  if (r.mutations) {
    L.push('## Critical mutations', '');
    L.push('| Mutation | Result |', '|---|---|');
    for (const m of r.mutations) L.push(`| ${m.name} | ${m.killed ? 'killed' : '**SURVIVED**'} |`);
    L.push('');
  } else L.push('## Critical mutations', '', 'No mutation results were available to this report.', '');
  const insufficient = r.requirements.filter((x) => x.status !== 'verified');
  L.push('## Requirements with insufficient evidence', '');
  if (!insufficient.length) L.push('None.', '');
  else {
    L.push('| ID | Critical | Status | Missing |', '|---|---|---|---|');
    for (const x of insufficient) {
      const missing = x.methods
        .filter((m) => !m.satisfied)
        .map((m) => `${m.method}: ${m.reason}`)
        .join('; ');
      L.push(`| ${x.id} | ${x.critical ? 'yes' : ''} | ${x.status} | ${missing} |`);
    }
    L.push('');
  }
  L.push('## All requirements', '');
  L.push('| ID | Title | Critical | Status | Evidence |', '|---|---|---|---|---|');
  for (const x of r.requirements) {
    const ev = x.methods.map((m) => `${m.satisfied ? '✓' : m.failing ? '✗' : '·'} ${m.method}`).join(' ');
    L.push(`| ${x.id} | ${x.title} | ${x.critical ? 'yes' : ''} | ${x.status} | ${ev} |`);
  }
  L.push('');
  if (r.unknownTags.length) {
    L.push('## Tests tagged with unknown requirement IDs', '');
    for (const t of r.unknownTags) L.push(`- ${t}`);
    L.push('');
  }
  return L.join('\n');
}
