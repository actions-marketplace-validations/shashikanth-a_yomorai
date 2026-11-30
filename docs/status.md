# Status and known limitations

Release 0.0.1, as of 2026-11-30. Derived from the code, the test suites under
`verification/`, and the caveats in the applications' own READMEs. "Tested
locally" means: run by the test suites on a developer machine (and on CI) in
Node with real Chromium where a browser is involved. The last committed
verification report shows the release gate **blocked**: many critical
requirements are partially verified or unverified ([Verification](verification.md)).

## Implemented and tested locally

| Area | Evidence |
|---|---|
| Review engine, all twelve stages, with the local host (`createLocalEngine`) | `verification/e2e/golden.e2e.test.ts` reviews every sample-application variant against its expected findings |
| Coordinator (states, approval, supersession, publication) and budget ledger | unit tests, conformance against the TLA+ models, named mutations |
| Classification gate | unit tests, conformance against the `classification` model |
| Production guard, isolation, navigation allowlist | `verification/e2e/browser.e2e.test.ts`, isolation conformance with a real browser, adversarial tests |
| Deterministic analyses (visual, DOM, accessibility, functional, runtime) | acceptance and e2e tests |
| Lighthouse measurement, in-process | `verification/e2e/perf.e2e.test.ts` |
| Scripted and human-assisted authentication through the engine library, with a local browser | `verification/e2e/auth.e2e.test.ts` |
| CLI (every command), local and against the API contract | `verification/e2e/cli.e2e.test.ts`, `verification/contracts/cli-remote.contract.test.ts`; quick start run by hand for this documentation |
| MCP server, local backend (in-memory transport) | `verification/e2e/mcp.e2e.test.ts` |
| Storage, evidence export, audit chain, migrations on SQLite | `verification/contracts/storage.contract.test.ts` |
| HTTP API (`packages/api`), as served by `yomorai serve` | `verification/contracts/api.contract.test.ts` |
| GitHub Action scripts and workflow checker | `verification/acceptance/github-action.test.ts`; both modes also run by hand with `node src/run.ts` |
| TLA+ models | `pnpm tlc`, all five pass and all five planted bugs are caught |

## Implemented but not yet run in the Cloudflare runtime

The Worker's own logic — webhook handling, the repository agent's core, the
ledger's core, the review run — is tested in Node over look-alikes of the
bindings (D1 on `node:sqlite`, an in-memory R2-like bucket, a map as Durable
Object storage, a fake GitHub, a scripted browser):
`verification/conformance/worker.integration.test.ts`. Not exercised by any
test:

- the `RepoAgent`, `LedgerObject`, `ReviewWorkflow` and `PerfRunner` classes
  themselves, Durable Object RPC, the Workflows step runtime and its retries,
  WebSocket broadcast, the cron trigger and the static assets binding;
- Browser Run through `@cloudflare/playwright`, including whether
  `serviceWorkers: 'block'` and `routeWebSocket` work there;
- D1 and R2 themselves (including R2 create-if-absent through the binding);
- the Lighthouse container on Cloudflare Containers;
- a clean-account installation with `yomorai init --cloudflare` (only
  `--dry-run` has been run).

## Not yet verified against live model providers

Model adapters (`packages/ai`, `packages/adapters-cloudflare/src/ai.ts`) are
tested against recorded response shapes, and the pipeline with scripted fake
models. No test calls Workers AI, DeepSeek or another live model. Unsettled:
Gemma's image input format and JSON-mode reliability on Workers AI; DeepSeek
schema-constrained output. Model output quality — whether intent inference and
classification proposals are good — has not been evaluated against live
models.

## Known limitations

**Installation**

- `init --cloudflare` runs `wrangler d1 migrations apply`, but the repository
  has no SQL migration files and the Worker does not migrate D1 itself, so the
  database stays empty and the Worker answers `schema_out_of_date`. Workaround:
  [`docs/scripts/d1-schema.ts`](self-hosting.md#4-database-schema) (checked
  on local SQLite only).
- `init --cloudflare` does not set `SESSION_SECRET` (required: the Worker
  refuses requests without it) or `PERF_RUNNER_TOKEN` (needed for performance
  analysis).
- The `doctor` model checks use the keys in your local environment, not the
  deployment's secrets.

**Reviews**

- Origins are exact; there are no patterns. Preview systems that give each
  deployment its own hostname (Cloudflare Pages' `<hash>.<project>.pages.dev`)
  are rejected with `origin_not_allowed` unless that hostname is listed.
- A scenario or route that names an authentication profile runs only in the
  profile's environment; the other environment reports it
  `precondition_unavailable`. Authenticated pages are therefore not compared
  between production and preview.
- Human-assisted sign-in is not available on the Cloudflare deployment (no
  remote live-view channel); a review that needs it fails there.
- `yomorai review` and the MCP server do not use authentication profiles.
- Remote reviews on a Cloudflare deployment accept only a pull-request number;
  URLs, categories, routes and viewports come from the configuration.
- Chromium only.
- The production guard keys on the HTTP method: state-changing GET endpoints
  are not stopped; requests to third-party origins are not blocked.
- Without a reasoning model most non-failure differences are `inconclusive`;
  without a pull request (CLI without `--pr`) nothing can be `intended_change`.
- Performance: INP only with `interactionForInp`; Lighthouse over Browser Run
  (CDP) is disabled.

**Operations**

- No metrics are collected: the `Metrics` class exists but no host wires it.
  The CLI and MCP server write no structured logs.
- Reported cost covers metered browser, runner, storage and model usage at a
  dated price table; it ignores free allowances, Browser Run concurrency
  charges and platform fees.
- `retention.auditDays` is validated but audit records are never deleted.
- Dashboard event streams poll D1 (about two-second updates). A configuration
  saved in the dashboard is replaced by the default-branch file at the next
  webhook.

**GitHub Action**

- The composite `action.yml` has not run on a GitHub-hosted runner. Local mode
  installs the pinned Yomorai workspace with `--ignore-scripts`; that install
  path is untested on a runner.

**Distribution**

- No published npm package or container image; everything runs from a clone.
