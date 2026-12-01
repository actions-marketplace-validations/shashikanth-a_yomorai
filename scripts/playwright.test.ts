import { describe, expect, it } from 'vitest';
import { methodForFile } from '../verification/traceability/lib.ts';
import { parseJUnit } from '../verification/traceability/status.ts';
import { mergeJUnit, rewriteJUnitPaths, SUITES } from './playwright.ts';

/** The shape Playwright's JUnit reporter writes: `classname` is the spec file relative to testDir. */
const playwrightXml = `<testsuites id="" name="" tests="3" failures="1" skipped="1" errors="0" time="1">
<testsuite name="dashboard.spec.ts" tests="3" failures="1" skipped="1">
<testcase name="shell › [DASH-008] axe finds &quot;no&quot; violations" classname="dashboard.spec.ts" time="0.4">
</testcase>
<testcase name="[DASH-001] read only" classname="dashboard.spec.ts" time="0.2">
<failure message="boom" type="expect"><![CDATA[boom]]></failure>
</testcase>
<testcase name="[DASH-003] live" classname="nested/live.spec.ts" time="0.1">
<skipped/>
</testcase>
</testsuite>
</testsuites>`;

describe('Playwright evidence', () => {
  it('[VERIFY-002] Playwright results become e2e evidence only once their file paths are repo-relative', () => {
    const before = parseJUnit(playwrightXml);
    expect(before.map((t) => t.file)).toEqual(['dashboard.spec.ts', 'dashboard.spec.ts', 'nested/live.spec.ts']);
    // As written by Playwright the tests would be filed as plain acceptance evidence.
    expect(before.map((t) => methodForFile(t.file))).toEqual(['acceptance', 'acceptance', 'acceptance']);

    const after = parseJUnit(rewriteJUnitPaths(playwrightXml, 'apps/web/tests'));
    expect(after).toEqual([
      { file: 'apps/web/tests/dashboard.spec.ts', title: 'shell › [DASH-008] axe finds "no" violations', outcome: 'passed' },
      { file: 'apps/web/tests/dashboard.spec.ts', title: '[DASH-001] read only', outcome: 'failed' },
      { file: 'apps/web/tests/nested/live.spec.ts', title: '[DASH-003] live', outcome: 'skipped' },
    ]);
    expect(after.map((t) => methodForFile(t.file))).toEqual(['e2e', 'e2e', 'e2e']);
  });

  it('[VERIFY-002] rewriting is idempotent and replaces any file attribute already present', () => {
    const once = rewriteJUnitPaths(playwrightXml, 'apps/web/tests/');
    expect(rewriteJUnitPaths(once, 'apps/web/tests')).toBe(once);
    const forged = playwrightXml.replace('classname="dashboard.spec.ts" time="0.4"', 'classname="dashboard.spec.ts" file="verification/e2e/x.e2e.test.ts" time="0.4"');
    expect(parseJUnit(rewriteJUnitPaths(forged, 'apps/web/tests'))[0]!.file).toBe('apps/web/tests/dashboard.spec.ts');
  });

  it('[VERIFY-002] the results of a suite run in phases merge into one file that keeps every test case', () => {
    const timing = playwrightXml
      .replace('tests="3" failures="1" skipped="1" errors="0" time="1"', 'tests="1" failures="0" skipped="0" errors="0" time="2"')
      .replace(
        /<testsuite [\s\S]*<\/testsuite>/,
        '<testsuite name="landing.spec.ts" tests="1"><testcase name="scenes › [LAND-006] frame rate" classname="landing.spec.ts" time="2"></testcase></testsuite>',
      );
    const merged = mergeJUnit([playwrightXml, timing]);
    expect(merged).toMatch(/<testsuites [^>]*tests="4" failures="1" skipped="1" errors="0" time="3"/);
    expect(parseJUnit(merged).map((t) => [t.title, t.outcome])).toEqual([...parseJUnit(playwrightXml), ...parseJUnit(timing)].map((t) => [t.title, t.outcome]));
    expect(parseJUnit(merged)).toHaveLength(4);
    expect(mergeJUnit([playwrightXml])).toBe(playwrightXml);
  });

  it('[VERIFY-002] every Playwright suite writes into a directory the plan counts as e2e', () => {
    for (const s of SUITES) expect(methodForFile(`${s.app}/${s.testDir}/x.spec.ts`)).toBe('e2e');
  });
});
