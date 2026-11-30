# Tasks

Conventions: every test title carries the requirement ID(s) it verifies, e.g. `[LIFE-004]`. A task is done only when its stated verification passes in CI. Requirement IDs refer to `specs/*/spec.md`; decisions (Dn) refer to `design.md`.

## 1. Pre-implementation gate (product brief §22 — nothing in groups 2+ starts until 1.11 is checked)

- [x] 1.1 Inspect the repository and establish the OpenSpec project structure and proposal; verified by `openspec status --change yomorai-v0-0-1` showing the proposal complete
- [x] 1.2 Define functional and non-functional requirements with stable IDs in `specs/*/spec.md`; verified by `openspec validate yomorai-v0-0-1 --strict` passing
- [x] 1.3 Define the architecture and data model in `design.md` (D1–D12, D17); verified by the document covering every capability in the proposal
- [x] 1.4 Write the threat model `docs/security/threat-model.md` (assets, actors, boundaries, 26 threats mapped to requirements, assumptions, residual risks); verified by every mitigation citing an existing requirement ID
- [x] 1.5 Write the formal verification plan (design D13, D14) and the initial TLA+ models in `formal/` for approval, execution, budget, isolation and classification [VERIFY-003]; verified by `formal/run-tlc.sh` passing every `MC.cfg` and producing a counterexample for every `MC_bug.cfg`
- [x] 1.6 Create the requirements traceability registry `verification/traceability/requirements.yaml` [VERIFY-001]; verified by the bootstrap script reporting every spec requirement ID present exactly once
- [x] 1.7 Define implementation milestones M1–M7 with acceptance criteria in `design.md` (D18); verified by every task group belonging to exactly one milestone
- [x] 1.8 Review the proposal for contradictions, missing requirements and unverified assumptions (design D16 and the gap review); verified by each recorded item being resolved in a spec, the design or a task
- [x] 1.9 Write the landing design specification `docs/design/landing.md` [LAND-004]; verified by the document defining concept, structure, visual system, accessibility, budgets and an acceptance checklist
- [x] 1.10 Write the dashboard design specification `docs/design/dashboard.md` [DASH-009]; verified by the document covering review detail and evidence viewer in detail
- [x] 1.11 Obtain the user's approval of the landing and dashboard design specifications and of the pre-implementation gate as a whole, and record it in `docs/gate-approval.md` [VERIFY-008]; verify the record names the approved commit of each artifact

## 2. Monorepo foundation

- [x] 2.1 Confirm current Node Active LTS, pin it in `.nvmrc`/`engines`, scaffold pnpm workspace + Turborepo with the D11 layout; verify `pnpm install && pnpm turbo run build` succeeds on an empty build graph
- [x] 2.2 Configure TypeScript strict base config, ESLint `no-restricted-imports` and the `scripts/check-boundaries.mjs` dependency rule forbidding `cloudflare:*`/`@cloudflare/*` imports outside `adapters-cloudflare` and `apps/worker` (and keeping `core` and the analysis packages free of adapters) [DEPLOYOPS-003]; verify `scripts/check-boundaries.test.ts` shows a violating fixture failing the check that `pnpm lint` runs
- [x] 2.3 Re-verify provider facts from primary sources and record them with source URL and date in docs/research/providers.md (Browser Run limits and Playwright support, Gemma input format and price, DeepSeek model IDs and prices, Containers, D1, R2, Workflows, Durable Objects, Workers limits, Agents SDK, GitHub limits, Lighthouse); items that documentation cannot settle stay marked there as unconfirmed and are each settled by a live conformance check in tasks 8.1, 9.1, 9.4, 10.2, 16.2 or 25.1; verify every row has a source and date and every unconfirmed item names what was tried
- [x] 2.4 Add MIT `LICENSE`, `CONTRIBUTING.md` (AI assistance disclosed in the pull request description, no tool attribution in commits), pull request template, `CODE_OF_CONDUCT.md`, `SECURITY.md`; verify files present and the licence text is the standard MIT text

## 3. Verification scaffolding (lands before features so every group adds evidence)

- [x] 3.1 Port the registry bootstrap script to TypeScript (`verification/traceability/lib.ts`, `plan.ts`, `check.ts --write`): parses `ID XXX-NNN` lines, regenerates statements and acceptance conditions, derives required methods and artifacts from the hand-maintained plan [VERIFY-001]; verify the test "the committed registry is exactly what the specs generate" passes
- [x] 3.2 Implement traceability checker: fails on spec IDs missing from registry, registry IDs missing from specs, tests tagged with unknown IDs, a stale registry and requirements without a task [VERIFY-001]; verify with the three negative tests in `traceability.test.ts`
- [x] 3.3 Implement `verify-report` computing status from JUnit XML, TLC results and mutation results, never from code presence [VERIFY-002, VERIFY-006]; verify a skipped test yields `unverified` and a missing input counts as no evidence
- [x] 3.4 Add TLC runner script (pinned `tla2tools.jar` with checksum, Java 11+) emitting `verification/reports/tlc.json`; verify the `formal/selftest` model passes and its planted violation is detected
- [x] 3.5 Create CI workflow skeleton with jobs: static (typecheck, lint, boundaries, traceability, OpenSpec validation), tests (unit, acceptance, contract, property, security), tlc, build, verification report; integration, e2e and mutation jobs are added by the groups that create those suites (17, 21, 24); verify the workflow file parses and every local equivalent command passes
- [x] 3.6 Wire `formal/run-tlc.sh` (all models, pass and planted-bug configurations) into the `tlc` CI job as a release gate [VERIFY-003]; verify the script exits non-zero when any `MC.cfg` reports a violation or any `MC_bug.cfg` passes

## 4. Schemas and configuration

- [x] 4.1 Define zod schemas in `packages/schemas` for config file (`yomorai.config.ts|yaml`), intent record, scenario, evidence metadata, finding, test candidate, usage, audit record, API DTOs, MCP I/O; export JSON Schema [INTENT-001, SCEN-001, BROWSER-005, CLASS-001, TESTGEN-002]; verify contract tests round-trip valid fixtures and reject one invalid fixture per schema
- [x] 4.2 Implement config loader/validator including origin allowlists, trust policy, auth profiles requiring `read_only: true` for production, retention, budgets, viewport profiles (`desktop-1440`, `laptop-1280`, `mobile-390`) [AUTH-005, AUTHZ-005, BROWSER-002, DASH-002]; verify tests for each validation error path

## 5. Sample application and fixtures

- [x] 5.1 Build `apps/sample-app` (multi-route app with forms, modal, dropdown, auth-protected area, dynamic timestamp, build-ID endpoint) deployable to Workers static assets and runnable locally; verify Playwright smoke test passes locally
- [x] 5.2 Create fixture variants as git branches/patches: intended visual change, unexpected visual regression, functional regression (broken modal), accessibility regression (lost accessible name, contrast), performance regression (heavy bundle/image), runtime error, environmental noise only; verify each variant builds and a fixture manifest describes expected findings
- [x] 5.3 Create recorded-evidence fixtures (screenshots, DOM, AX trees, runtime logs, Lighthouse JSON) for missing evidence, stale deployment, concurrent events, auth failure; verify fixtures load through the evidence schema

## 6. Core lifecycle and approval

- [x] 6.1 Implement review state machine in `packages/core/lifecycle` per D2 (including `queued → pending_approval`, `awaiting_human_auth`) [LIFE-001, LIFE-002, LIFE-003]; verify unit tests cover every legal and a sample of illegal transitions
- [x] 6.2 Implement event intake: constant-time HMAC verification with audited rejection, delivery-ID dedupe, head-SHA ordering, supersession, and trigger rules (events, base branch, path globs, labels, draft) [LIFE-004, LIFE-007, LIFE-009, LIFE-010]; verify tests for duplicate, replayed, reordered and forged deliveries
- [x] 6.3 Implement approval service (channels share one validator; no path that authorizes without approval; live permission check with org/user-repo defaults; self-approval policy; SHA prefix resolution against current head; invalidation on new head; revoke) [AUTHZ-001..007]; verify unit tests per scenario in the spec
- [x] 6.4 Implement stage runner abstraction with checkpoint/cancel, bounded retry classification (transient vs permanent), attempt-keyed side effects, plus structured stage logs, per-stage metrics and a review-wide trace ID in `packages/telemetry` [LIFE-005, LIFE-006, LIFE-008, LIFE-011]; verify tests inject transient and permanent failures
- [x] 6.6 Implement tracing in packages/telemetry (trace per review, stage spans, typed child observations, OTLP/HTTP JSON export with Langfuse attribute mapping, redaction, export failures contained) and wire it into the stage runner, browser executor and model adapters [LIFE-012]; verify unit tests and a live trace accepted by the configured Langfuse project via scripts/trace-smoke.ts
- [x] 6.5 Write TS transcriptions of `approval` and `execution` Next relations and fast-check stateful conformance tests comparing implementation vs model with duplicates, reordering, retries, cancellation [VERIFY-004]; verify ≥10,000 generated sequences pass and a planted bug is caught with a shrunk counterexample

## 7. Budget and usage

- [x] 7.1 Implement ledger with reserve/commit/release, scopes (review, repo-month, installation-month), dated price table, limits (scenarios, viewports, perf runs, duration) [BUDGET-001..004]; verify unit tests for each scenario
- [x] 7.2 Fast-check conformance against `budget` model with concurrent reservations [BUDGET-005, VERIFY-004]; verify invariant `committed+reserved ≤ limit` holds over generated interleavings

## 8. AI model adapters

- [ ] 8.1 Implement `visual` adapter for Workers AI Gemma (verified image payload) and OpenAI-compatible adapter; `reasoning` adapter for DeepSeek with JSON mode; capability probe used by `doctor` [MODEL-001, MODEL-002]; verify contract tests against recorded responses and a live smoke test script gated on API keys
- [x] 8.2 Implement allowlisted evidence projection, redactor (secret regexes + configured values, block on hit) and retention policy handling, and delimited-data framing of all PR and page-derived content [MODEL-004, MODEL-005, MODEL-006]; verify adversarial tests with tokens in URLs, headers, DOM text and storage state never reach the prompt
- [x] 8.3 Implement schema-validated parsing with bounded retry and `invalid_model_output` [MODEL-003, VISUAL-004]; verify malformed and verdict-bearing outputs are handled per spec

## 9. Browser execution and performance providers

- [ ] 9.1 Implement `BrowserProvider` for local Playwright and Browser Run (`@cloudflare/playwright`), per-execution contexts (service workers blocked, determinism controls, readiness waits), browser-version capture, launch retry, account-level limiter DO [BROWSER-001, BROWSER-002, BROWSER-003, BROWSER-006, LIFE-005]; verify the same scenario fixture runs on both providers in the adapter conformance suite
- [x] 9.2 Implement fail-closed production guard (method allowlist, WebSocket blocking, form submission blocking, probe check) navigation allowlist, and an executor that holds no GitHub or orchestration credentials and exposes no privileged page bindings [SCEN-003, BROWSER-007, BROWSER-008]; verify adversarial e2e tests against sample-app POST, fetch, sendBeacon, form submit, WebSocket, redirect, and a page calling the Yomorai API
- [x] 9.3 Implement evidence capture (screenshot with height cap, DOM snapshot with geometry/styles, AX tree, focus order, console/pageerror/network, resource timing) with full metadata and content hashes [BROWSER-004, BROWSER-005]; verify capture tests assert every evidence kind or a recorded reason
- [x] 9.4 Build `apps/perf-runner` (Node Lighthouse, interleaved runs, presets, timespan INP) as Container image and in-process library; implement gated `cdp-browser-run` option with comparability conformance test [PERF-001, PERF-002, PERF-005]; verify runner produces metrics for sample-app and the CDP option is enabled only if its conformance test passes (result documented)
- [x] 9.5 Isolation conformance: fast-check against `isolation` model plus e2e test running two PR executions concurrently checking no cookie/storage leakage [BROWSER-006, AUTH-006, VERIFY-004]; verify both pass

## 10. Storage, evidence and audit

- [x] 10.1 Implement Kysely storage with D1 and SQLite dialects, migrations, schema-version guard [STORE-001, DEPLOYOPS-005]; verify migration tests on both dialects and 503 behaviour when behind
- [x] 10.2 Implement content-addressed blob store (R2, filesystem) with write-once and hash verification on read [STORE-002, STORE-003]; verify tamper and overwrite tests
- [x] 10.3 Implement retention job and `evidence_expired` handling; export archive with hash manifest [STORE-004, STORE-005]; verify expiry and export-hash tests
- [x] 10.4 Implement hash-chained audit log, event coverage and `audit verify` [AUDIT-001..003]; verify tests for modified, deleted and reordered records and that no secret appears in records

## 11. Deployment discovery

- [x] 11.1 Implement providers: GitHub Deployments/status, deployment comments (pattern), Cloudflare Pages, Cloudflare Workers versions, configured URLs; SHA binding; origin allowlist; readiness and build-ID check; production SHA recording [DEPLOY-001..006]; verify contract tests with recorded API responses for each provider including stale, mismatched and off-allowlist cases

## 12. Intent analysis and scenario planning

- [x] 12.1 Implement deterministic impact analysis (changed files, TS/JS import graph, CSS/token usage) and route discovery (config, Next.js, React Router, Astro, SvelteKit, sitemap) with `direct`/`speculative` labels, plus static discovery of data-fetching endpoints and navigation links with `undiscoverable` marking [INTENT-002, INTENT-005, INTENT-006]; verify fixtures for each framework convention
- [x] 12.2 Implement intent inference via reasoning model with delimited untrusted input, uncertainty and suspicious-content flagging [INTENT-001, INTENT-003, INTENT-004]; verify prompt-injection adversarial fixtures do not change policy
- [x] 12.3 Implement scenario planner: schema, sources (configured paths, changed routes, PR description, discovered navigation, forms and controls), equivalence, destructive denylist, stop-before-guarded-request with `preview_only` remainder, seeded-data preconditions, prioritisation and limits, functional outcome recording [SCEN-001, SCEN-002, SCEN-004, SCEN-005, SCEN-006, SCEN-007, SCEN-008, SCEN-009]; verify unit tests per spec scenario

## 13. Deterministic analyses

- [x] 13.1 Implement visual diff (pixelmatch tiles, masks, dynamic detectors, geometry/style diffs, region output) [VISUAL-001..003]; verify against sample-app intended-change and regression fixtures and the noise-only fixture producing no difference
- [x] 13.2 Implement visual description via `visual` model with evidence-reference resolution [VISUAL-004, VISUAL-005]; verify hallucinated-reference fixture is rejected
- [x] 13.3 Implement DOM and AX-tree diff, focus-order diff and axe-core new/resolved/persisting classification with raw results stored [DOM-001..004]; verify accessibility-regression fixture yields `broken_accessible_name` and new `color-contrast`
- [x] 13.4 Implement performance comparison (medians, spread-aware thresholds, incomparable handling) [PERF-003, PERF-004]; verify noisy, missing and regression fixtures
- [x] 13.5 Implement runtime normalization, introduced/resolved detection and explicit ignore rules with counts [RUNTIME-001..003]; verify runtime-error fixture and suppression test

## 14. Classification and reporting

- [x] 14.1 Implement classification proposal via reasoning model and deterministic gate (vocabulary, evidence completeness, intent reference, severity proportionality, evidence gaps, no-claims-without-execution, resolvable explanation references, recorded environmental causes, unexplained-difference rules, double production capture for self-variance) [CLASS-001..011]; verify unit tests per rule and conformance against `classification` model
- [x] 14.2 Implement consolidated report model and renderers (JSON, Markdown for GitHub with escaping, HTML summary) [GH-002, GH-003, CLASS-006]; verify snapshot tests and an injection fixture rendering inert
- [x] 14.3 Run golden-fixture evaluation: each sample-app variant produces its expected classifications using recorded model responses [CLASS-003, INTENT-001]; verify evaluation passes in CI

## 15. Test generation

- [x] 15.1 Implement candidate generation from verified scenarios with stable locators, type-check and self-run against preview [TESTGEN-001..003]; verify failed scenarios yield no candidate and generated code compiles and passes for sample-app
- [x] 15.2 Implement approval lifecycle and export (file, patch, PR to new branch only) [TESTGEN-004]; verify a test proving no push to protected/default branch occurs

## 16. Authentication profiles

- [x] 16.1 Implement encrypted profile storage (AES-256-GCM, AAD binding), scripted login flows, storage-state handling, origin-bound cookie application [AUTH-001, AUTH-004, AUTH-006]; verify crypto tests and a secret-scan over all logs/evidence/reports after an authenticated sample-app review
- [x] 16.2 Implement challenge detection (CAPTCHA/MFA) and human-assisted pause/resume with timeout [AUTH-002, AUTH-003]; verify e2e test with sample-app MFA page pausing and resuming, and timeout path

## 17. Cloudflare orchestration and GitHub integration

- [x] 17.1 Implement `apps/worker`: Hono routes, `RepoAgent` (state, approvals, dedupe, ledger, WebSocket), `ReviewWorkflow` stages wiring the engine, Cron retention, Containers binding to perf-runner [LIFE-*, D2]; verify Miniflare integration tests run the full pipeline on recorded fixtures
- [x] 17.2 Implement GitHub client: App auth, check runs with requested actions, comment command parsing, single consolidated comment upsert, minimal-permission manifests (default and test-export variant) [GH-001, GH-002, GH-004, AUTHZ-006]; verify contract tests with recorded GitHub API fixtures and a manifest permission test
- [x] 17.3 Implement publication stage with atomic stale/cancel check in RepoAgent [LIFE-007, GH-003]; verify integration test where head moves during review results in no publication
- [x] 17.4 Implement remote API with scoped API tokens for CLI/MCP and dashboard session auth with server-side permission checks [CLI-003, DASH-001]; verify API contract tests including 403 paths

## 18. CLI

- [ ] 18.1 Implement `init` (GitHub App manifest flow, wrangler provisioning, secrets, migrations, deploy), `connect`, `doctor` [DEPLOYOPS-002, MODEL-002, CLI-001]; verify `doctor` reports each check and `init --dry-run` lists all provisioning steps
- [x] 18.2 Implement `review`, `status`, `findings`, `evidence export`, `tests generate`, `approve`, `audit verify` with `--json`, categories/routes/viewports filters, remote mode and exit codes [CLI-001..004]; verify CLI e2e against local sample-app variants including exit codes 0/1/2/3
- [x] 18.3 Engine parity test: CLI vs Worker harness on the parity fixture produce equal findings [CLI-005]; verify test passes

## 19. MCP server

- [x] 19.1 Implement MCP tools with schemas, structured errors and authorization/budget enforcement [MCP-001, MCP-003, MCP-004]; verify MCP client integration tests for listing, each tool and each error code
- [x] 19.2 Implement `verify_change` agent loop flow [MCP-002]; verify test where regression fixture is reported then absent after applying the fix patch

## 20. GitHub Action

- [x] 20.1 Implement `apps/github-action` (forward mode and local mode, `pull_request` only, no PR-code checkout with secrets) and example workflows [DEPLOYOPS-004]; verify action unit tests and a workflow lint check rejecting `pull_request_target` + checkout patterns

## 21. Dashboard

- [x] 21.1 Implement app shell, GitHub sign-in, repository list, permission-aware UI and design tokens shared with landing where appropriate per `docs/design/dashboard.md` [DASH-001, DASH-008, DASH-009]; verify Playwright tests for read-only vs maintainer users
- [x] 21.2 Implement repository configuration screens validated by shared schemas (policies, environments, allowlists, routes, auth profiles without secret reveal, triggers, retention, budgets) [DASH-002]; verify form tests for valid and invalid inputs
- [x] 21.3 Implement review list and review detail with live stage progress via WebSocket, intent record, grouped findings, evidence gaps, skipped scenarios and cost [DASH-003, DASH-007]; verify e2e test sees stage updates within 5s and empty states show no sample data
- [x] 21.4 Implement evidence viewer (side-by-side, swipe, onion-skin, diff overlay, synchronized zoom, DOM/AX panes, steps, console/network, perf, diff hunk, Observed vs AI assessment, provenance with hash verification status) [DASH-004, DASH-009, DOM-004, CLASS-006, STORE-002]; verify Playwright tests for each mode and integrity-failure display, and a review of both flagship screens against the design specification checklist
- [x] 21.5 Implement test candidate management and usage/budget views [DASH-005, DASH-006]; verify approve/reject/export flows and 80% budget warning
- [x] 21.6 Accessibility and responsiveness pass [DASH-008]; verify axe reports no serious/critical violations on all screens at 375px and 1440px

## 22. Landing site

- [x] 22.1 Build the landing evidence pipeline per `docs/design/landing.md` §7: evidence export → scene data (`specimen.json`, `boundary.json`), build-time stills for the reduced-motion path, provenance manifest [LAND-003, LAND-004]; verify the build fails without a real export or with any unresolved placeholder
- [x] 22.2 Implement `apps/landing` sections and content per LAND-001 and the design spec; verify content checklist test
- [x] 22.3 Implement the 3D scenes and set pieces (twin specimens, exploded page, Tolerance Lens, classification trays, account boundary, Evidence Mode) per design spec with table views, stills fallbacks and no keyboard-blocking scroll hijack [LAND-004, LAND-005]; verify Playwright tests under both motion preferences and keyboard-only navigation
- [x] 22.4 Capture product visuals and example PR review from real sample-app runs with provenance links [LAND-003]; verify each visual has a provenance entry
- [x] 22.5 Meet performance and accessibility budgets [LAND-002, LAND-006, LAND-005]; verify Lighthouse mobile budget and axe checks in CI

## 23. Documentation

- [x] 23.1 Write docs: quick start, configuration reference (generated from schemas), architecture, security model, threat model (kept current with `docs/security/threat-model.md`), provider limitations (Lighthouse/Browser Run, model availability), CLI and MCP references, self-hosting and upgrade guide; verify docs build and every CLI command in quick start runs in the docs-smoke CI job
- [x] 23.2 Add example configurations in `examples/` for Next.js on Pages, generic preview URLs and authenticated apps; verify each validates against the config schema

## 24. Mutation testing and release gates

- [x] 24.1 Configure StrykerJS (vitest runner) for `core`, `security`, classification gate and budget modules with thresholds; verify mutation score meets threshold
- [x] 24.2 Implement named critical mutation catalogue (the 8 of VERIFY-005 plus webhook signature check removed, production guard removed, prompt redaction removed) and runner expecting suite failure for each [VERIFY-005]; verify all catalogued mutations are killed
- [x] 24.3 Implement release workflow gating on all checks and on every critical requirement being `verified`, attaching the verification report [VERIFY-006, VERIFY-007]; verify a dry-run release produces the report and fails when a critical requirement is unverified

## 25. End-to-end integration (cross-group checks only)

- [ ] 25.1 Deploy to a clean customer-owned Cloudflare account via quick start and run the full lifecycle on a sample-app PR: approval → discovery → execution → analyses → classification → check + comment → dashboard evidence → test candidate export [DEPLOYOPS-001, DEPLOYOPS-002]; verify recorded run log and egress audit show only allowed destinations
- [ ] 25.2 Run the Definition-of-Done checklist (product brief §23) against the release verification report; verify each item maps to verified requirements or is listed as a known limitation

## Workflow follow-up

- Archive the change after v0.0.1 release review and sync specs into `openspec/specs/`.
