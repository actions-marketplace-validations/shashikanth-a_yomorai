import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MUTATION } from '../traceability/plan.ts';
import { CATALOGUE, type Edit, type Mutation } from './catalogue.ts';

export const editsOf = (m: Mutation): Edit[] => [{ find: m.find, replace: m.replace }, ...(m.also ?? [])];

export const occurrences = (text: string, needle: string): number => (needle === '' ? 0 : text.split(needle).length - 1);

/**
 * Apply every edit of a mutation to a source text. Throws when an anchor does
 * not occur exactly once: the code moved and the catalogue must be updated.
 */
export function applyMutation(source: string, m: Mutation): string {
  // Every anchor is checked against the original text first, so an earlier
  // replacement can neither create nor hide a later anchor.
  for (const e of editsOf(m)) {
    const n = occurrences(source, e.find);
    if (n !== 1) throw new Error(`${m.name}: anchor occurs ${n} times in ${m.file} (expected exactly 1): ${JSON.stringify(e.find)}`);
    if (e.find === e.replace) throw new Error(`${m.name}: an edit replaces its anchor with itself`);
  }
  let out = source;
  for (const e of editsOf(m)) {
    if (occurrences(out, e.find) !== 1) throw new Error(`${m.name}: edits overlap in ${m.file}: ${JSON.stringify(e.find)}`);
    out = out.replace(e.find, () => e.replace);
  }
  return out;
}

/**
 * Static consistency of the catalogue with the verification plan and with the
 * tree under `root`. Returns one line per problem; empty means consistent.
 */
export function checkCatalogue(root: string, catalogue: Mutation[] = CATALOGUE): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const m of catalogue) {
    if (names.has(m.name)) problems.push(`${m.name}: listed more than once`);
    names.add(m.name);
    const planned = MUTATION[m.requirement];
    if (planned === undefined) problems.push(`${m.name}: the plan has no mutation for requirement ${m.requirement}`);
    else if (planned !== m.name) problems.push(`${m.name}: the plan maps ${m.requirement} to ${planned}`);
    if (!m.description.trim()) problems.push(`${m.name}: no description`);
    const file = join(root, m.file);
    if (!existsSync(file)) problems.push(`${m.name}: file does not exist: ${m.file}`);
    else {
      try {
        if (applyMutation(readFileSync(file, 'utf8'), m) === readFileSync(file, 'utf8')) problems.push(`${m.name}: the mutation changes nothing`);
      } catch (error) {
        problems.push((error as Error).message);
      }
    }
    if (m.tests.length === 0) problems.push(`${m.name}: no tests listed`);
    for (const t of m.tests) if (!existsSync(join(root, t))) problems.push(`${m.name}: test file does not exist: ${t}`);
  }
  for (const [requirement, name] of Object.entries(MUTATION)) {
    if (!names.has(name)) problems.push(`${name}: planned for ${requirement} but missing from the catalogue`);
  }
  return problems;
}
