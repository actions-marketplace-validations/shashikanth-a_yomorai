/**
 * Requirements traceability check (VERIFY-001).
 *
 *   pnpm traceability            fail if specs, registry and test tags disagree
 *   pnpm traceability --write    regenerate requirements.yaml from the specs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRegistry, checkTraceability, readRegistry, registryPath, renderRegistry, scanTestTags } from './lib.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const generated = buildRegistry(root);
const text = renderRegistry(generated);
const path = registryPath(root);

if (process.argv.includes('--write')) {
  writeFileSync(path, text);
  console.log(`wrote ${generated.count} requirements (${generated.critical} critical)`);
  process.exit(0);
}

const committed = existsSync(path) ? readRegistry(root) : { count: 0, critical: 0, requirements: [] };
const problems = checkTraceability({
  specIds: generated.requirements.map((r) => r.id),
  registryIds: committed.requirements.map((r) => r.id),
  testTags: scanTestTags(root),
  registryUpToDate: existsSync(path) && readFileSync(path, 'utf8') === text,
  untasked: generated.requirements.filter((r) => r.tasks.length === 0).map((r) => r.id),
});

if (problems.length) {
  console.error(`Traceability problems (${problems.length}):`);
  for (const p of problems) console.error(`  ${p.detail}`);
  process.exit(1);
}
console.log(`Traceability: ok (${generated.count} requirements, ${generated.critical} critical)`);
