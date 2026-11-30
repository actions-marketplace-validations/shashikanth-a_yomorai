import tseslint from 'typescript-eslint';

// DEPLOYOPS-003: Cloudflare-specific modules may be imported only by the
// Cloudflare adapter package and the Worker application.
const cloudflareOnly = {
  patterns: [
    { group: ['cloudflare:*', '@cloudflare/*', 'agents', 'agents/*'], message: 'Cloudflare APIs are allowed only in packages/adapters-cloudflare and apps/worker (DEPLOYOPS-003).' },
  ],
};

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/.astro/**', '**/.wrangler/**', '**/fixtures/violations/**', 'apps/landing/public/**', '**/*.d.ts', 'verification/reports/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['packages/**/*.ts', 'apps/cli/**/*.ts', 'apps/mcp/**/*.ts', 'apps/github-action/**/*.ts', 'apps/perf-runner/**/*.ts'],
    ignores: ['packages/adapters-cloudflare/**'],
    rules: { 'no-restricted-imports': ['error', cloudflareOnly] },
  },
  { files: ['apps/cli/**/*.ts', 'scripts/**', 'apps/perf-runner/**/*.ts', 'verification/traceability/**'], rules: { 'no-console': 'off' } },
);
