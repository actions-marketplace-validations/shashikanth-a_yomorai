// Copies axe-core's browser bundle (and pixelmatch) into the Worker as plain text, so it can be
// injected into pages under audit. Imported directly, the bundler would turn
// it into a JavaScript module whose default export is an object, not source.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', 'package.json'));
const out = join(here, '..', 'src', 'generated', 'axe.min.txt');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'));
// pixelmatch's source, for comparing screenshots inside Browser Run pages (VISUAL-006).
writeFileSync(join(dirname(out), 'pixelmatch.txt'), readFileSync(require.resolve('pixelmatch'), 'utf8'));
