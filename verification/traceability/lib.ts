import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { parse as parseYaml, stringify } from 'yaml';
import { E2E, INTEGRATION, METHOD_LOCATIONS, MODEL, MUTATION, type Method } from './plan.ts';

export const ID_PATTERN = /[A-Z]+-\d{3}/g;

export interface SpecRequirement {
  id: string;
  title: string;
  capability: string;
  critical: boolean;
  statement: string;
  spec: string;
  acceptance: string[];
}

export interface RegistryEntry extends SpecRequirement {
  methods: Method[];
  artifacts: { kind: Method; where: string; ref: string }[];
  tasks: string[];
}

export interface Registry {
  count: number;
  critical: number;
  requirements: RegistryEntry[];
}

const posix = (p: string) => p.split(sep).join('/');

function* walk(dir: string, skip: (name: string) => boolean): Generator<string> {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (skip(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p, skip);
    else yield p;
  }
}

const skipDir = (name: string) =>
  name === 'node_modules' || name === 'dist' || name === 'fixtures' || name.startsWith('.');

/** Spec files: main specs plus the specs of every in-flight change. */
export function specFiles(root: string): string[] {
  const out: string[] = [];
  for (const f of walk(join(root, 'openspec', 'specs'), skipDir)) if (basename(f) === 'spec.md') out.push(f);
  const changes = join(root, 'openspec', 'changes');
  if (existsSync(changes)) {
    for (const change of readdirSync(changes)) {
      if (change === 'archive') continue;
      for (const f of walk(join(changes, change, 'specs'), skipDir)) if (basename(f) === 'spec.md') out.push(f);
    }
  }
  return out.sort();
}

export function parseSpec(path: string, root: string): SpecRequirement[] {
  const text = readFileSync(path, 'utf8');
  const capability = basename(dirname(path));
  const blocks = text.split(/^### Requirement: /m).slice(1);
  return blocks.map((block) => {
    const title = block.split('\n')[0]!.trim();
    const m = /^ID ([A-Z]+-\d{3})( \(critical\))?\. (.*)$/m.exec(block);
    if (!m) throw new Error(`${posix(relative(root, path))}: requirement "${title}" has no ID line`);
    const acceptance = [...block.matchAll(/^#### Scenario: (.+)$/gm)].map((s) => s[1]!.trim());
    return {
      id: m[1]!,
      title,
      capability,
      critical: Boolean(m[2]),
      statement: m[3]!.trim(),
      spec: posix(relative(root, path)),
      acceptance,
    };
  });
}

export function parseSpecs(root: string): SpecRequirement[] {
  const reqs = specFiles(root).flatMap((f) => parseSpec(f, root));
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const r of reqs) (seen.has(r.id) ? dup : seen).add(r.id);
  if (dup.size) throw new Error(`duplicate requirement IDs: ${[...dup].sort().join(', ')}`);
  return reqs.sort((a, b) => a.capability.localeCompare(b.capability) || a.id.localeCompare(b.id));
}

/** Expand "CLASS-001..011", "LIFE-*" and plain IDs found in a line of text. */
export function idsIn(text: string, known?: Iterable<string>): string[] {
  const ids = new Set<string>(text.match(ID_PATTERN) ?? []);
  for (const m of text.matchAll(/([A-Z]+)-(\d{3})\.\.(?:[A-Z]+-)?(\d{3})/g)) {
    for (let n = Number(m[2]); n <= Number(m[3]); n++) ids.add(`${m[1]}-${String(n).padStart(3, '0')}`);
  }
  if (known) {
    for (const m of text.matchAll(/([A-Z]+)-\*/g)) {
      for (const k of known) if (k.startsWith(`${m[1]}-`)) ids.add(k);
    }
  }
  return [...ids];
}

/** Requirement ID -> task numbers that reference it, from every change's tasks.md. */
export function taskReferences(root: string, known: string[]): Map<string, string[]> {
  const refs = new Map<string, string[]>();
  const changes = join(root, 'openspec', 'changes');
  if (!existsSync(changes)) return refs;
  for (const change of readdirSync(changes)) {
    const file = join(changes, change, 'tasks.md');
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^- \[[ xX]\] (\d+\.\d+) /.exec(line);
      if (!m) continue;
      for (const id of idsIn(line, known)) refs.set(id, [...(refs.get(id) ?? []), m[1]!]);
    }
  }
  return refs;
}

const byTaskNumber = (a: string, b: string) => {
  const [a1, a2] = a.split('.').map(Number);
  const [b1, b2] = b.split('.').map(Number);
  return a1! - b1! || a2! - b2!;
};

export function planFor(req: SpecRequirement): Pick<RegistryEntry, 'methods' | 'artifacts'> {
  const tag = `[${req.id}]`;
  const methods: Method[] = ['acceptance'];
  const artifacts: RegistryEntry['artifacts'] = [
    { kind: 'acceptance', where: 'packages/**, apps/**, verification/acceptance/**', ref: tag },
  ];
  if (INTEGRATION.has(req.capability)) {
    methods.push('integration');
    artifacts.push({ kind: 'integration', where: METHOD_LOCATIONS.integration.join(', '), ref: tag });
  }
  if (E2E.has(req.capability)) {
    methods.push('e2e');
    artifacts.push({ kind: 'e2e', where: METHOD_LOCATIONS.e2e.join(', '), ref: tag });
  }
  const model = MODEL[req.id];
  if (model) {
    methods.push('model', 'property');
    artifacts.push({ kind: 'model', where: `formal/${model.model}/${model.module}.tla`, ref: model.checks.join(', ') });
    artifacts.push({ kind: 'property', where: METHOD_LOCATIONS.property.join(', '), ref: tag });
  }
  const mutation = MUTATION[req.id];
  if (mutation) {
    methods.push('mutation');
    artifacts.push({ kind: 'mutation', where: `verification/mutations/${mutation}.patch`, ref: 'must be killed' });
  }
  if (req.critical && !model && !INTEGRATION.has(req.capability) && !E2E.has(req.capability)) {
    methods.push('adversarial');
    artifacts.push({ kind: 'adversarial', where: METHOD_LOCATIONS.adversarial.join(', '), ref: tag });
  }
  return { methods, artifacts };
}

export function buildRegistry(root: string): Registry {
  const reqs = parseSpecs(root);
  const refs = taskReferences(root, reqs.map((r) => r.id));
  const requirements = reqs.map((r) => ({
    ...r,
    ...planFor(r),
    tasks: [...new Set(refs.get(r.id) ?? [])].sort(byTaskNumber),
  }));
  return { count: requirements.length, critical: requirements.filter((r) => r.critical).length, requirements };
}

const HEADER = [
  '# Requirements traceability registry.',
  '# Generated by verification/traceability/check.ts from the OpenSpec specs and plan.ts.',
  '# Do not edit by hand: change the spec, tasks.md or plan.ts and regenerate (pnpm traceability --write).',
  '# "methods" and "artifacts" state the evidence each requirement NEEDS. They are not a claim that it exists.',
  '# Status is never stored here: the verification report computes it from CI results (VERIFY-002).',
  '',
].join('\n');

export const registryPath = (root: string) => join(root, 'verification', 'traceability', 'requirements.yaml');
export const renderRegistry = (r: Registry) => HEADER + stringify(r, { lineWidth: 0 });
export const readRegistry = (root: string): Registry => parseYaml(readFileSync(registryPath(root), 'utf8')) as Registry;

export interface TestTag {
  id: string;
  file: string;
  line: number;
  title: string;
}

const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|js)$/;

/** Requirement tags in test titles: it('[LIFE-004] ...') or it('[AUTHZ-002, AUTHZ-003] ...'). */
export function scanTestTags(root: string): TestTag[] {
  const tags: TestTag[] = [];
  for (const top of ['packages', 'apps', 'scripts', 'verification']) {
    for (const file of walk(join(root, top), skipDir)) {
      if (!TEST_FILE.test(file)) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((text, i) => {
        const m = /\b(?:it|test|describe)(?:\.\w+)*\(\s*(['"`])(.*?)\1/.exec(text);
        if (!m) return;
        for (const group of m[2]!.matchAll(/\[([A-Z]+-\d{3}(?:\s*,\s*[A-Z]+-\d{3})*)\]/g)) {
          for (const id of group[1]!.split(/\s*,\s*/)) {
            tags.push({ id, file: posix(relative(root, file)), line: i + 1, title: m[2]! });
          }
        }
      });
    }
  }
  return tags;
}

export function methodForFile(file: string): Exclude<Method, 'model' | 'mutation'> {
  for (const method of ['property', 'adversarial', 'integration', 'e2e'] as const) {
    if (METHOD_LOCATIONS[method].some((p) => file.startsWith(p))) return method;
  }
  return 'acceptance';
}

export interface TraceabilityProblem {
  kind: 'missing_from_registry' | 'missing_from_specs' | 'unknown_test_tag' | 'stale_registry' | 'no_task';
  id?: string;
  detail: string;
}

/** VERIFY-001: specs, registry and test tags must agree. */
export function checkTraceability(input: {
  specIds: string[];
  registryIds: string[];
  testTags: TestTag[];
  registryUpToDate?: boolean;
  untasked?: string[];
}): TraceabilityProblem[] {
  const problems: TraceabilityProblem[] = [];
  const spec = new Set(input.specIds);
  const reg = new Set(input.registryIds);
  for (const id of spec) {
    if (!reg.has(id)) problems.push({ kind: 'missing_from_registry', id, detail: `${id} is in the specs but not in the registry` });
  }
  for (const id of reg) {
    if (!spec.has(id)) problems.push({ kind: 'missing_from_specs', id, detail: `${id} is in the registry but not in the specs` });
  }
  for (const t of input.testTags) {
    if (!spec.has(t.id)) problems.push({ kind: 'unknown_test_tag', id: t.id, detail: `${t.file}:${t.line} is tagged with unknown requirement ${t.id}` });
  }
  if (input.registryUpToDate === false) {
    problems.push({ kind: 'stale_registry', detail: 'requirements.yaml differs from what the specs generate; run pnpm traceability --write' });
  }
  for (const id of input.untasked ?? []) {
    problems.push({ kind: 'no_task', id, detail: `${id} is not referenced by any task` });
  }
  return problems;
}
