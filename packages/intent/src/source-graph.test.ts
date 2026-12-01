import { describe, expect, it } from 'vitest';
import { buildImportGraph, isAppModule, normalizePath } from './source-graph.ts';
import { scanCss } from './css.ts';
import { tokenize } from './scan.ts';

describe('import scanning', () => {
  it('[INTENT-002] recognises every import form and resolves extensions and index files', () => {
    const graph = buildImportGraph({
      'src/main.tsx': [
        `import React from 'react';`,
        `import App, { helper as h } from './App';`,
        `import * as utils from './utils';`,
        `import './styles/global.css';`,
        `import type { Thing } from './types';`,
        `export { Button } from './components';`,
        `export * from './lib/extra.js';`,
        `const Lazy = () => import('./pages/Lazy');`,
        `const legacy = require('./legacy.cjs');`,
        `const data = require("lodash");`,
      ].join('\n'),
      'src/App.tsx': 'export default function App() { return null; }\nexport const helper = 1;',
      'src/utils/index.ts': 'export const u = 1;',
      'src/styles/global.css': 'body { margin: 0 }',
      'src/types.ts': 'export interface Thing { a: 1 }',
      'src/components/index.ts': `export { Button } from './Button';`,
      'src/components/Button.tsx': 'export function Button() { return null; }',
      'src/lib/extra.ts': 'export const extra = 1;',
      'src/pages/Lazy.tsx': 'export default function Lazy() { return null; }',
      'src/legacy.cjs': 'module.exports = {};',
    });
    expect(graph.importsOf('src/main.tsx', { includeTypeOnly: true })).toEqual([
      'src/App.tsx',
      'src/components/index.ts',
      'src/legacy.cjs',
      'src/lib/extra.ts',
      'src/pages/Lazy.tsx',
      'src/styles/global.css',
      'src/types.ts',
      'src/utils/index.ts',
    ]);
    // Type-only imports are erased at build time and are not runtime edges.
    expect(graph.importsOf('src/main.tsx')).not.toContain('src/types.ts');
    expect(graph.externals['src/main.tsx']).toEqual(['lodash', 'react']);
    expect(graph.importersOf('src/components/Button.tsx')).toEqual(['src/components/index.ts']);
    expect(graph.edges.find((e) => e.to === 'src/pages/Lazy.tsx')?.kind).toBe('dynamic');
    expect(graph.edges.find((e) => e.to === 'src/legacy.cjs')?.kind).toBe('require');
    expect(graph.unresolved).toEqual([]);
  });

  it('[INTENT-002] ignores import-like text in comments, strings, templates, regexes and JSX text', () => {
    const graph = buildImportGraph({
      'a.tsx': [
        `// import x from './comment';`,
        `/* import y from './block'; require('./block2') */`,
        `const s = "import z from './string'";`,
        'const t = `import w from \'./template\' ${require("./real-in-template")}`;',
        `const re = /import v from '\\/regex'/;`,
        `export function A() {`,
        `  return <p title="it's">Don't import q from './jsx-text' {/* require('./jsx-comment') */}</p>;`,
        `}`,
        `const half = 4 / 2; const other = require('./real');`,
        `const generic = <T,>(x: T) => x;`,
        `import { late } from './late';`,
      ].join('\n'),
      'real.ts': '',
      'late.ts': '',
      'comment.ts': '',
      'block.ts': '',
      'block2.ts': '',
      'string.ts': '',
      'template.ts': '',
      'regex.ts': '',
      'jsx-text.ts': '',
      'jsx-comment.ts': '',
      'real-in-template.ts': '',
    });
    expect(graph.importsOf('a.tsx')).toEqual(['late.ts', 'real.ts']);
  });

  it('[INTENT-002] resolves tsconfig/jsconfig path aliases, baseUrl and caller-supplied aliases', () => {
    const graph = buildImportGraph(
      {
        'tsconfig.json': `{
        // comments and trailing commas are allowed here
        "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"], "~lib": ["./src/lib/index.ts"], }, },
      }`,
        'src/pages/Home.tsx': `import { Card } from '@/components/Card';\nimport lib from '~lib';\nimport { x } from 'src/lib/x';\nimport pkg from '@scope/pkg';\nimport { gone } from '@/missing';\nimport { z } from '#z/zed';`,
        'src/components/Card.tsx': 'export const Card = () => null;',
        'src/lib/index.ts': 'export default 1;',
        'src/lib/x.ts': 'export const x = 1;',
        'vendor/zed.ts': 'export const z = 1;',
      },
      { aliases: { '#z': 'vendor' } },
    );
    expect(graph.importsOf('src/pages/Home.tsx')).toEqual(['src/components/Card.tsx', 'src/lib/index.ts', 'src/lib/x.ts', 'vendor/zed.ts']);
    expect(graph.externals['src/pages/Home.tsx']).toEqual(['@scope/pkg']);
    expect(graph.unresolved).toEqual([{ from: 'src/pages/Home.tsx', specifier: '@/missing' }]);
  });

  it('[INTENT-002] follows re-exports to the declaring module', () => {
    const graph = buildImportGraph({
      'src/page.tsx': `import { Button, Card as C } from './ui';\nimport Def from './ui/Default';\nconst Lazy = lazy(() => import('./ui/Lazy'));\nfunction Local() { return null; }`,
      'src/ui/index.ts': `export { Button } from './Button';\nexport * from './cards';\nimport Thing from './Thing';\nexport { Thing };`,
      'src/ui/Button.tsx': 'export function Button() { return null; }',
      'src/ui/cards.ts': `export { default as Card } from './Card';`,
      'src/ui/Card.tsx': 'export default function Card() { return null; }',
      'src/ui/Thing.tsx': 'export default function Thing() { return null; }',
      'src/ui/Default.tsx': 'export default function Default() { return null; }',
      'src/ui/Lazy.tsx': 'export default function Lazy() { return null; }',
    });
    expect(graph.resolveBinding('src/page.tsx', 'Button')).toBe('src/ui/Button.tsx');
    expect(graph.resolveBinding('src/page.tsx', 'C')).toBe('src/ui/Card.tsx');
    expect(graph.resolveBinding('src/page.tsx', 'Def')).toBe('src/ui/Default.tsx');
    expect(graph.resolveBinding('src/page.tsx', 'Lazy')).toBe('src/ui/Lazy.tsx');
    expect(graph.resolveBinding('src/page.tsx', 'Local')).toBe('src/page.tsx');
    expect(graph.resolveBinding('src/page.tsx', 'Unknown')).toBeNull();
    expect(graph.chain('src/page.tsx', 'src/ui/Card.tsx')).toEqual(['src/page.tsx', 'src/ui/index.ts', 'src/ui/cards.ts', 'src/ui/Card.tsx']);
    expect(graph.facts('src/ui/Card.tsx')?.componentName).toBe('Card');
  });

  it('[INTENT-002] terminates on import cycles and returns a shortest chain', () => {
    const graph = buildImportGraph({
      'a.ts': `import './b';\nimport './d';`,
      'b.ts': `import './c';`,
      'c.ts': `import './a';\nimport './d';\nexport * from './b';`,
      'd.ts': `import './e';\nexport * from './d';`,
      'e.ts': `export * from './c';`,
    });
    expect(graph.reachableFrom('a.ts')).toEqual(['b.ts', 'c.ts', 'd.ts', 'e.ts']);
    expect(graph.reachableFrom('e.ts')).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts']);
    expect(graph.chain('a.ts', 'e.ts')).toEqual(['a.ts', 'd.ts', 'e.ts']);
    expect(graph.chain('e.ts', 'a.ts')).toEqual(['e.ts', 'c.ts', 'a.ts']);
    expect(graph.importersOf('d.ts')).toEqual(['a.ts', 'c.ts']);
    expect(graph.chain('a.ts', 'nowhere.ts')).toBeNull();
    // A star re-export cycle must not loop while resolving a name.
    expect(graph.resolveBinding('a.ts', 'nothing')).toBeNull();
  });

  it('[INTENT-002] reads the script, style and markup parts of Vue, Svelte and Astro files', () => {
    const graph = buildImportGraph(
      {
        'src/App.vue': `<template><RouterLink to="/about" class="nav-link">About</RouterLink></template>\n<script setup lang="ts">\nimport Card from './Card.vue';\n</script>\n<style scoped>\n@import './card.css';\n.x { color: var(--brand); }\n</style>`,
        'src/Card.vue': '<template><div /></template>',
        'src/card.css': '.card { color: red }',
        'src/routes/+page.svelte': `<script lang="ts">\n  import Widget from '$lib/Widget.svelte';\n</script>\n<a href="/pricing">Pricing</a>\n<Widget />`,
        'src/lib/Widget.svelte': '<div class="widget">w</div>',
        'src/pages/index.astro': `---\nimport Layout from '../layouts/Base.astro';\nconst title = "import nothing from './nope'";\n---\n<Layout><a href="/blog">Blog</a></Layout>\n<script>import '../scripts/client.ts';</script>`,
        'src/layouts/Base.astro': '<slot />',
        'src/scripts/client.ts': 'export {};',
      },
      { aliases: { $lib: 'src/lib' } },
    );
    expect(graph.importsOf('src/App.vue')).toEqual(['src/Card.vue', 'src/card.css']);
    expect(graph.tokensUsedIn('src/App.vue')).toEqual(['--brand']);
    expect(graph.facts('src/App.vue')?.navTargets).toEqual(['/about']);
    expect(graph.importsOf('src/routes/+page.svelte')).toEqual(['src/lib/Widget.svelte']);
    expect(graph.facts('src/routes/+page.svelte')?.navTargets).toEqual(['/pricing']);
    expect(graph.importsOf('src/pages/index.astro')).toEqual(['src/layouts/Base.astro', 'src/scripts/client.ts']);
    expect(graph.filesReferencingClass('widget')).toEqual([{ file: 'src/lib/Widget.svelte', exact: true }]);
  });
});

describe('stylesheets and design tokens', () => {
  it('[INTENT-002] treats @import/@use as imports and url() as not an import', () => {
    const graph = buildImportGraph({
      'src/styles/main.scss': `@use 'tokens';\n@use "sass:math";\n@import './reset.css', "theme";\n@import url("./print.css") print;\n// @import './commented';\n/* @import './block'; */\n.hero { background: url('./hero.png'); }\n.x { background: url(./other.css); }`,
      'src/styles/_tokens.scss': ':root { --gap: 4px; }',
      'src/styles/reset.css': '* { margin: 0 }',
      'src/styles/theme.scss': '.t { color: red }',
      'src/styles/print.css': '.p { color: black }',
      'src/styles/other.css': '.o { color: blue }',
      'src/styles/commented.css': '',
      'src/styles/block.css': '',
      'src/app.css': `@import "tailwindcss";\n@import "components.css";\n@import "https://fonts.example.com/a.css";`,
      'src/components.css': '.c { color: red }',
    });
    expect(graph.importsOf('src/styles/main.scss')).toEqual(['src/styles/_tokens.scss', 'src/styles/print.css', 'src/styles/reset.css', 'src/styles/theme.scss']);
    expect(graph.importsOf('src/app.css')).toEqual(['src/components.css']);
    expect(graph.externals['src/app.css']).toEqual(['https://fonts.example.com/a.css', 'tailwindcss']);
  });

  it('[INTENT-002] records the custom properties a stylesheet defines and the files that use them', () => {
    const graph = buildImportGraph({
      'src/tokens.css': `:root {\n  --radius: 4px; /* --not-a-token: 1 */\n  --radius-button: var(--radius);\n  --color-primary: #33f;\n}\n[data-theme='dark'] { --color-primary: #99f; }`,
      'src/base.css': `body { color: var(--color-primary); }\n.button, .card > .cta { border-radius: var( --radius-button , 2px); }\n.site-nav a:hover { color: var(--color-primary) }\n@media (min-width: 600px) { .panel:not(.open) { padding: var(--gap, var(--radius)); } }`,
      'src/Chip.tsx': 'export const Chip = () => <span className="chip" style={{ borderRadius: "var(--radius)" }} />;',
      'src/Button.tsx': 'export function Button({ kind }) { const classes = [\'button\', `button--${kind}`].join(" "); return <button type="button" className={classes} />; }',
      'src/Plain.tsx': 'export const Plain = () => <button type="button">button</button>;',
    });
    expect(graph.tokensDefinedIn('src/tokens.css')).toEqual(['--color-primary', '--radius', '--radius-button']);
    expect(graph.tokensUsedIn('src/base.css')).toEqual(['--color-primary', '--gap', '--radius', '--radius-button']);
    expect(graph.tokensUsedIn('src/Chip.tsx')).toEqual(['--radius']);
    expect(graph.filesUsingToken('--radius')).toEqual(['src/Chip.tsx', 'src/base.css']);
    expect(graph.expandTokens(['--radius'])).toEqual(['--radius', '--radius-button']);
    expect(graph.tokenUsages('--radius-button')).toEqual([{ file: 'src/base.css', kind: 'css', classes: ['button', 'cta'], global: false }]);
    expect(graph.tokenUsages('--color-primary')).toEqual([
      { file: 'src/base.css', kind: 'css', classes: [], global: true },
      { file: 'src/base.css', kind: 'css', classes: ['site-nav'], global: false },
    ]);
    expect(graph.tokenUsages('--radius').find((u) => u.kind === 'css')?.classes).toEqual(['panel']);
    // Only class contexts count: `type="button"` and text are not class references.
    expect(graph.filesReferencingClass('button')).toEqual([{ file: 'src/Button.tsx', exact: true }]);
    expect(graph.filesReferencingClass('button--primary')).toEqual([{ file: 'src/Button.tsx', exact: false }]);
  });

  it('[INTENT-002] resolves SCSS nesting with & to the styled class', () => {
    const facts = scanCss('.card {\n  &__title { color: var(--a); }\n  &:hover { color: var(--b); }\n  h2 { color: var(--c); }\n  .badge { color: var(--d); }\n}', true);
    expect(facts.uses).toEqual([
      { token: '--a', classes: ['card__title'], global: false },
      { token: '--b', classes: ['card'], global: false },
      { token: '--c', classes: ['card'], global: false },
      { token: '--d', classes: ['badge'], global: false },
    ]);
  });
});

describe('scanner robustness', () => {
  it('[INTENT-002] scans megabyte-sized adversarial input in linear time', () => {
    const inputs = [
      '/'.repeat(1_000_000),
      '<'.repeat(500_000),
      'a < b '.repeat(150_000),
      '`${'.repeat(100_000),
      '<a>'.repeat(200_000),
      '{'.repeat(300_000) + "import x from './x'",
      'import {'.repeat(100_000),
      `const x = '${'\\'.repeat(999_990)}`,
      'export const A = () => <div className="a">{[1].map((i) => <b key={i}>it\'s</b>)}</div>;\n'.repeat(12_000),
    ];
    const started = Date.now();
    for (const input of inputs) {
      expect(Array.isArray(tokenize(input, true))).toBe(true);
      buildImportGraph({ 'big.tsx': input, 'big.css': input, 'big.vue': input });
    }
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it('[INTENT-002] normalises paths and tells application modules from tests and tooling', () => {
    expect(normalizePath('./src//a/../b/./c.ts')).toBe('src/b/c.ts');
    expect(isAppModule('src/components/Button.tsx')).toBe(true);
    for (const path of ['README.md', 'src/Button.test.tsx', 'src/__tests__/a.ts', 'vite.config.ts', 'src/types.d.ts', 'e2e/smoke.spec.ts', 'src/Button.stories.tsx']) {
      expect(isAppModule(path)).toBe(false);
    }
  });
});
