import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseJUnit } from '../verification/traceability/status.ts';
import { parseShardExpectations, readEvidence, readJUnitFiles, shardBlockers, type JUnitFile } from './release-check.ts';

/** A Vitest-style JUnit file with one test case per [file, title]. */
const junit = (cases: [file: string, title: string][]) =>
  `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="${cases.length}" failures="0" errors="0" time="1">
${cases.map(([file, title]) => `  <testcase classname="${file}" file="${file}" name="${title}" time="0.1"></testcase>`).join('\n')}
</testsuites>`;

const file = (name: string, cases: [string, string][]): JUnitFile => ({ name, tests: parseJUnit(junit(cases)) });

const A: [string, string] = ['verification/e2e/a.e2e.test.ts', '[LIFE-003] a'];
const B: [string, string] = ['verification/e2e/b.e2e.test.ts', '[LIFE-003] b'];
const C: [string, string] = ['verification/e2e/c.e2e.test.ts', '[LIFE-003] c'];

const complete = (): JUnitFile[] => [file('junit-e2e-shard-1-of-3.xml', [A]), file('junit-e2e-shard-2-of-3.xml', [B]), file('junit-e2e-shard-3-of-3.xml', [C])];

describe('sharded test results at the release gate', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('[VERIFY-014] three complete, disjoint e2e shards are accepted and every test is read exactly once', () => {
    expect(shardBlockers(complete(), { e2e: 3 })).toEqual([]);
    const tests = complete().flatMap((f) => f.tests);
    expect(tests.map((t) => t.title)).toEqual([A[1], B[1], C[1]]);
  });

  it('[VERIFY-014] a missing e2e shard blocks the release gate', () => {
    const files = complete().filter((f) => f.name !== 'junit-e2e-shard-2-of-3.xml');
    expect(shardBlockers(files)).toEqual(['missing shard result file junit-e2e-shard-2-of-3.xml']);
    expect(shardBlockers(files, { e2e: 3 })).toEqual(['missing shard result file junit-e2e-shard-2-of-3.xml']);
  });

  it('[VERIFY-014] when every expected shard file is missing, the gate is blocked rather than passed', () => {
    const others = [file('junit-tests.xml', [A])];
    expect(shardBlockers(others)).toEqual([]);
    expect(shardBlockers(others, { e2e: 3 })).toEqual([
      'missing shard result file junit-e2e-shard-1-of-3.xml (no results of the e2e tests)',
      'missing shard result file junit-e2e-shard-2-of-3.xml (no results of the e2e tests)',
      'missing shard result file junit-e2e-shard-3-of-3.xml (no results of the e2e tests)',
    ]);
  });

  it('[VERIFY-014] a test case that appears in more than one shard file blocks the release gate', () => {
    const files = complete();
    files[2] = file('junit-e2e-shard-3-of-3.xml', [C, A]);
    expect(shardBlockers(files, { e2e: 3 })).toEqual([`test "${A[1]}" in ${A[0]} appears in more than one shard result file (junit-e2e-shard-1-of-3.xml, junit-e2e-shard-3-of-3.xml)`]);
    // The same title in another file is a different test.
    files[2] = file('junit-e2e-shard-3-of-3.xml', [C, ['verification/e2e/other.e2e.test.ts', A[1]]]);
    expect(shardBlockers(files, { e2e: 3 })).toEqual([]);
  });

  it('[VERIFY-014] shard files that disagree on the shard count, name an impossible shard or hold no tests block the gate', () => {
    expect(shardBlockers([...complete(), file('junit-e2e-shard-1-of-2.xml', [])], { e2e: 3 })).toEqual([
      'shard result files of e2e disagree on the number of shards (2, 3)',
      'e2e must arrive as 3 shard result files; found shards of 2, 3',
      'missing shard result file junit-e2e-shard-2-of-2.xml',
      'shard result file junit-e2e-shard-1-of-2.xml has no test cases',
    ]);
    expect(shardBlockers([...complete(), file('junit-e2e-shard-4-of-3.xml', [['verification/e2e/d.e2e.test.ts', 'd']])])).toEqual([
      'shard result file junit-e2e-shard-4-of-3.xml names a shard outside 1..3',
    ]);
    expect(shardBlockers([file('junit-e2e-shard-1-of-2.xml', [A]), file('junit-e2e-shard-2-of-2.xml', [B])], { e2e: 3 })).toEqual([
      'e2e must arrive as 3 shard result files; found shards of 2',
      'missing shard result file junit-e2e-shard-1-of-3.xml',
      'missing shard result file junit-e2e-shard-2-of-3.xml',
      'missing shard result file junit-e2e-shard-3-of-3.xml',
    ]);
  });

  it('[VERIFY-014] the release gate merges every shard file in the reports directory into its test evidence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-shards-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'junit-tests.xml'), junit([['scripts/x.test.ts', '[VERIFY-007] x']]));
    writeFileSync(join(dir, 'junit-e2e-shard-1-of-3.xml'), junit([A]));
    writeFileSync(join(dir, 'junit-e2e-shard-2-of-3.xml'), junit([B]));
    writeFileSync(join(dir, 'junit-e2e-shard-3-of-3.xml'), junit([C]));
    writeFileSync(join(dir, 'not-junit.xml'), junit([['ignored.test.ts', 'ignored']]));

    expect(readJUnitFiles(dir).map((f) => f.name)).toEqual(['junit-e2e-shard-1-of-3.xml', 'junit-e2e-shard-2-of-3.xml', 'junit-e2e-shard-3-of-3.xml', 'junit-tests.xml']);
    expect(
      readEvidence(dir)
        .tests!.map((t) => t.title)
        .sort(),
    ).toEqual([A[1], B[1], C[1], '[VERIFY-007] x'].sort());
    expect(shardBlockers(readJUnitFiles(dir), { e2e: 3 })).toEqual([]);

    rmSync(join(dir, 'junit-e2e-shard-3-of-3.xml'));
    expect(shardBlockers(readJUnitFiles(dir), { e2e: 3 })).toEqual(['missing shard result file junit-e2e-shard-3-of-3.xml']);
  });

  it('[VERIFY-014] --shards names the suites that must arrive sharded, and rejects malformed values', () => {
    expect(parseShardExpectations(['--write', '--shards', 'e2e=3'])).toEqual({ e2e: 3 });
    expect(parseShardExpectations(['--shards', 'e2e=3,web=2'])).toEqual({ e2e: 3, web: 2 });
    expect(parseShardExpectations([])).toEqual({});
    expect(() => parseShardExpectations(['--shards'])).toThrow(/needs/);
    expect(() => parseShardExpectations(['--shards', 'e2e=0'])).toThrow(/expected/);
    expect(() => parseShardExpectations(['--shards', 'e2e'])).toThrow(/expected/);
  });
});
