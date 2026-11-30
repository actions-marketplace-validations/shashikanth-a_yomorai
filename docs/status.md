# Status and known limitations

Release 0.0.1 with the review-speed-and-hardening change, as of 2026-12-01. Derived from the code, the test suites under
`verification/`, and the caveats in the applications' own READMEs. "Tested
locally" means: run by the test suites on a developer machine (and on CI) in
Node with real Chromium where a browser is involved. The last committed
verification report shows the release gate **passing** (all 68 critical
requirements verified); some non-critical requirements of the speed groups
are partially verified ([Verification](verification.md)). The typical review
(3 routes × 2 viewports, sample application, fixture models) takes about
32 s locally.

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
| TLA+ models | `pnpm tlc`: all six models (approval, execution, budget, isolation, classification, cache) pass and every planted bug is caught |
| Performance measurement beside the browser stages, report published with performance pending and updated | `verification/acceptance/performance-offpath.test.ts`, `verification/e2e/perf-offpath.e2e.test.ts` |
| Production-baseline cache and opt-in pre-capture | `verification/adversarial/baseline-cache.test.ts`, `verification/adversarial/precapture.test.ts`, `verification/model-based/cache.conformance.test.ts`, `verification/e2e/baseline-cache.e2e.test.ts` |
| Model I/O hardening (image redaction, truncation, refusal, repair, fallback, skipping, per-call profiles) | `verification/contracts/model-adapters.contract.test.ts`, `verification/acceptance/model-hardening.test.ts`, `verification/adversarial/model-image-redaction.test.ts` |
| Spend ledger and dated price table; spend in API, CLI, MCP, dashboard, comment footer and traces | `verification/model-based/spend.property.test.ts`, `verification/adversarial/spend-ledger.test.ts`, `verification/acceptance/spend.test.ts`, API, CLI and MCP contract tests, `apps/web/tests` |
| Repository memory (maintainer-created, expiring, audited) | `verification/adversarial/memory.test.ts`, API contract tests, `apps/web/tests` |
| Evaluations: adversarial set, replay set, judge calibration tooling, bake-off (recorded replies) | `verification/adversarial/adversarial-eval.test.ts`, `verification/acceptance/evals.test.ts` |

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
models. No test calls Workers AI, DeepSeek or another live model, and no live
call was made for this change (no credentials were available). Unsettled:

- whether each default model accepts its reasoning parameter, `json_schema`
  response format and image input as its documentation says, and its
  first-try JSON validity (the bake-off measures this; its live part reports
  skipped without credentials);
- output limits: the defaults are 1.5 × the 95th percentile of the golden
  variants' recorded fixture replies (intent 256, classification 1,088
  tokens); replies of reasoning models that count reasoning tokens as output
  may need more, which the bake-off will show (a cut-off reply is repaired
  once with double the limit);
- the default models per plan are not yet confirmed by a bake-off report;
- the judge is uncalibrated: no human labels exist, so no judge criterion
  gates anything;
- AI Gateway caching has not been checked against a live gateway.

## Known limitations

**Installation**

- The D1 migration (`apps/worker/migrations/0001_initial.sql`) has been checked
  on local SQLite only, not against D1.
- The `doctor` model checks use the keys in your local environment, not the
  deployment's secrets.

**Reviews**

- Origins are exact; there are no patterns. Preview systems that give each
  deployment its own hostname (Cloudflare Pages' `<hash>.<project>.pages.dev`)
  are rejected with `origin_not_allowed` unless that hostname is listed.
- A signed-in scenario is compared between production and preview only when
  its profile declares a `counterpart` for the other environment; otherwise it
  runs in one environment and the other reports `precondition_unavailable`.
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

- Stage metrics are collected per review but not exported anywhere.
  The CLI and MCP server write no structured logs.
- Reported cost covers metered browser, runner, storage and model usage at a
  dated price table; it ignores free allowances, Browser Run concurrency
  charges and platform fees. It is an estimate; the provider's billing is
  authoritative.
- Pre-capture and the baseline cache, the Workflow's performance step and
  the per-batch steps have not run on Cloudflare; Browser Run throughput at
  4, 6 and 8 contexts, per-batch CPU on Workers, Smart Placement's effect on
  Workflow steps and the Cloudflare latency targets are measured only on a
  deployment.
- The pull-request comment keeps its one-line cost in the run details
  (GH-002); the optional cost footer (`report.costFooter`, off by default)
  adds the breakdown, the price table date and the estimate notice.
- CI sharding and caches have not run on GitHub-hosted runners yet.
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
