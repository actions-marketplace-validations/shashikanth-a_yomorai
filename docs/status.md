# Status and known limitations

Release 0.0.1 with the review-speed-and-hardening change, as of 2026-12-01. Derived from the code, the test suites under
`verification/`, and the caveats in the applications' own READMEs. "Tested
locally" means: run by the test suites on a developer machine (and on CI) in
Node with real Chromium where a browser is involved. The last committed
verification report shows the release gate **passing** (all 68 critical
requirements verified); some non-critical requirements of the speed groups
are partially verified ([Verification](verification.md)). The typical review
(3 routes × 2 viewports, sample application, fixture models) takes about
32 s locally. On Cloudflare (Workers Paid, live models) the same review takes
about 3 to 4 minutes; see [Verified on Cloudflare](#verified-on-cloudflare).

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

## Verified on Cloudflare

Deployed on a Workers Paid account on 2026-12-01 (Smart Placement and a
300 s CPU limit on, the Lighthouse container deployed), and exercised through
the [operator self-test](self-hosting.md#operator-self-test): reviews of the
sample application's `visual-regression` variant, with production and the
pull request's preview served by Cloudflare Pages, run by the real
`ReviewWorkflow` with the paid-plan default models through the Workers AI
binding.

| What | Result |
|---|---|
| D1 schema, R2 write-once evidence, Browser Run with the accessibility engine | `GET /healthz/deep` passes |
| `RepoAgent` and `LedgerObject` Durable Objects, their RPC, the review state machine and the budget ledger | every review created, approved, run and settled through them |
| `ReviewWorkflow`: one step per stage and per batch, batch steps overlapping, retries | 21 steps per typical review; failed batch attempts retried and resumed |
| Browser Run through `@cloudflare/playwright`, the production guard, in-browser pixel comparison | every review; at most 2 browsers per repository at once |
| Production-baseline cache | a re-push with the same production commit reuses production's captures |
| Spend ledger | model, browser and storage cost per review, hash chain verified |
| Workers AI default models (`glm-5.3`, `qwen3.8-27b`, `deepseek-v4.1-flash-1017`, `gemma-4-26b-a4b-it`) | every documented reasoning effort accepted, `json_schema` valid on the first try, a 32-token limit honoured; image input accepted except by `glm-5.3` |
| CPU | at most 17 s per Workflow invocation (one or more steps), against the 300 s limit |

Measured times (seconds; the targets were 20–40 s fresh and about 15 s for a
re-push):

| Review | Wall time | Browser batches | Vision call | Classification | Cost (estimate) |
|---|---|---|---|---|---|
| Typical, fresh (3 runs) | 178–241 | 104–156 | 50–60 | 12–13 | $0.10 |
| Typical, re-push (3 runs) | 189–219 | 92–136 | 65–69 | 10–18 | $0.10 |
| One route, one viewport | 119 | 42 | 52 | 11 | $0.04 |

A re-push reuses production's captures (browser time about 60 s instead of
140 s), but the batches of derived scenarios, the memory-limit restarts and
the vision call keep its wall time where a fresh review's is. About 95% of a
review's cost is model calls. Findings against the variant's
expected findings: the layout shift and the overlay on `/checkout` are found
as unintended changes in every run, and nothing unexpected is reported at
medium or above, but the intended footer change is never classified
`intended_change`: the model proposes it, and the gate rejects the
model's intent items (quote not found verbatim in the pull request, or
contradicted by an invariant item). The severity of the overlay, and so the
conclusion, varies between runs.

Found and fixed on the deployment: every intent reply was cut off at the
fixture-sized output limits (limits re-measured, design D14); a crop for the
vision model used a PNG library that cannot run on Workers; the performance
step started a second intent call; a batch step retried after its isolate
died could not write evidence again under the same identifiers; the
container image could not build (`corepack` is gone from Node 25, and the
Dockerfile-specific ignore file is not read by Wrangler).

## Implemented but not yet run in the Cloudflare runtime

The Worker's own logic — webhook handling, the repository agent's core, the
ledger's core, the review run — is tested in Node over look-alikes of the
bindings (D1 on `node:sqlite`, an in-memory R2-like bucket, a map as Durable
Object storage, a fake GitHub, a scripted browser):
`verification/conformance/worker.integration.test.ts`. Not exercised by any
test:

- the GitHub side on Cloudflare: webhooks, check runs, comments and the
  dashboard sign-in (the self-test reviews leave GitHub out);
- performance measurement in the Lighthouse container (deployed; no review
  configured a performance route yet), pre-capture, WebSocket broadcast and
  the cron trigger;
- whether `serviceWorkers: 'block'` and `routeWebSocket` take effect in
  Browser Run;
- a clean-account installation with `yomorai init --cloudflare` (only
  `--dry-run` has been run).

## Not yet verified against live model providers

The Workers AI default models were called live through the deployment (see
above); their output limits are now set from those replies (intent 1,216,
classification 4,160, vision 3,776 tokens; Workers AI reported no reasoning
tokens separately, so the counts include any reasoning). No test calls a
live model, and DeepSeek's own API has not been called. Unsettled:

- the default models per plan are not yet confirmed by a bake-off report;
- drafting and judging output limits are not measured;
- the judge is uncalibrated: no human labels exist, so no judge criterion
  gates anything;
- AI Gateway caching has not been checked against a live gateway.

## Known limitations

**Installation**

- The D1 migration file holds every schema version, so a database migrated
  at version 1 is not upgraded by `wrangler d1 migrations apply`; the missing
  part is applied by hand ([self-hosting](self-hosting.md#4-database-schema)).
- Browser Run was answered 404 for the deployment's own `workers.dev`
  hostname (the request never reached the Worker), so `GET /healthz/deep`
  takes `?url=` to open another site.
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
- A review on Cloudflare is far slower than the targets (see above). The
  steps of one Workflow instance share one isolate's 128 MB, and batches of
  derived scenarios (four at a time, several full-page screenshots each)
  intermittently exceed it; the batch is then retried, which costs about
  40 s. At most as many batch steps as the repository has browsers run at
  once.
- Pre-capture has not run on Cloudflare. Browser Run throughput at 6 and 8
  contexts and Smart Placement's effect on Workflow steps are not measured.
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
