/**
 * The same checks as `tsx verification/mutations/run.ts --check`, as a test.
 * This file is in no test project of the root configuration; run it with
 * `vitest run --root verification/mutations`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MUTATION } from '../traceability/plan.ts';
import { CATALOGUE } from './catalogue.ts';
import { applyMutation, checkCatalogue } from './check.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe('critical mutation catalogue', () => {
  it('[VERIFY-005] has exactly the mutations the verification plan names, each for its requirement', () => {
    expect(Object.fromEntries(CATALOGUE.map((m) => [m.requirement, m.name]))).toEqual(MUTATION);
  });

  it('[VERIFY-005] every file and test exists and every anchor occurs exactly once', () => {
    expect(checkCatalogue(root)).toEqual([]);
  });

  it('[VERIFY-005] a mutation whose anchor is missing or repeated fails loudly instead of passing', () => {
    const m = CATALOGUE[0]!;
    const source = readFileSync(root + m.file, 'utf8');
    expect(() => applyMutation(source.replace(m.find, ''), m)).toThrow(/occurs 0 times/);
    expect(() => applyMutation(source + m.find, m)).toThrow(/occurs 2 times/);
    expect(applyMutation(source, m)).not.toBe(source);
  });
});
