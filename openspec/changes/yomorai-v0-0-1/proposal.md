# Proposal: Yomorai v0.0.1 — Intent-Aware Frontend PR Review

## Why

Frontend pull requests are reviewed by reading diffs, but the real risk is in what the diff *does* to a running application: layout breaks on routes nobody opened, lost accessible names, new console errors, slower pages. Screenshot-diff tools report every pixel change without knowing what the PR meant to change, so teams either drown in noise or stop looking. Yomorai closes that gap: it infers what a PR intends, observes production and preview side by side in a real browser, and reports only evidence-backed, intent-classified findings in the PR — on infrastructure the customer owns.

The repository is greenfield (only OpenSpec scaffolding exists), so v0.0.1 establishes the entire product: the review engine, its Cloudflare deployment path, the developer surfaces, and the verification apparatus that proves the critical protocols (approval, execution, budget, isolation, classification) are implemented as specified.

## What Changes

- **New review engine** (portable TypeScript, no Cloudflare imports): intent and impact analysis, scenario planning, dual-environment browser execution, deterministic visual / DOM / accessibility / performance / runtime comparison, AI-assisted classification constrained by evidence, Playwright test-candidate generation, and consolidated reporting.
- **New security model**: maintainer approval bound to an exact head SHA, fork and trust policy checks, read-only production guard that blocks mutating requests, per-execution browser isolation, secrets that never reach models or logs, and an append-only audit log.
- **New Cloudflare deployment path** (customer-owned account): Worker control plane for GitHub webhooks, Workflows for durable review execution, an Agent per repository for live state, Browser Run for remote browsers, D1 for metadata, R2 for evidence, Workers AI (Gemma) for visual interpretation and a DeepSeek adapter for intent-aware classification. Lighthouse runs on a separate Node performance runner because it cannot run inside Workers.
- **New developer surfaces**: functional dashboard (repositories, reviews, evidence viewer, test candidates, usage and budgets), public landing site and documentation, CLI, MCP server and a GitHub Action — all driving the same engine.
- **New verification apparatus**: machine-readable requirements registry, TLA+ models checked by TLC, fast-check stateful conformance tests against the same models, contract / integration / end-to-end tests, Stryker mutation testing of critical modules, and a generated release verification report. CI gates releases on all of them.
- **New sample application and fixtures** exercising intended changes, regressions, environmental noise, missing evidence, stale deployments, concurrent events and authentication failures.

No existing behaviour is modified; there are no breaking changes.

## Capabilities

### New Capabilities

- `review-lifecycle`: review states, stage transitions, durable execution, retries, cancellation, idempotent event handling and stale-result rejection.
- `review-authorization`: maintainer approval tied to an exact commit SHA, trust policy, fork handling and approval invalidation.
- `deployment-discovery`: locating and verifying preview and production deployments bound to the PR head SHA.
- `intent-analysis`: structured inference of PR intent, affected routes and components, invariants and uncertainty.
- `scenario-planning`: deriving equivalent browser scenarios for production and preview, including production-safety constraints.
- `browser-execution`: running scenarios with consistent configuration, capturing evidence with full metadata, and isolating sessions.
- `visual-analysis`: deterministic visual comparison with masking, plus model-assisted description of observed differences.
- `dom-accessibility-analysis`: DOM and accessibility-tree comparison and deterministic accessibility audits.
- `performance-analysis`: repeated Lighthouse-based measurement with uncertainty-aware comparison.
- `runtime-analysis`: console, page-error and network-failure collection and comparison.
- `finding-classification`: evidence-constrained classification of findings and validation that conclusions are supported.
- `model-adapters`: configurable AI provider adapters, structured outputs, and prompt privacy guarantees.
- `test-authentication`: public, authenticated and human-assisted authentication profiles and secret handling.
- `evidence-storage`: persistence, provenance, integrity and retention of reviews and evidence.
- `test-generation`: Playwright test candidates derived from verified behaviour and their approval lifecycle.
- `github-reporting`: publication of GitHub Checks and consolidated PR comments for the exact reviewed SHA.
- `usage-budget`: usage metering, budget reservations, reconciliation and limit enforcement.
- `audit-logging`: append-only audit records for security-relevant actions.
- `review-dashboard`: the web application for repositories, reviews, evidence, tests and usage.
- `landing-site`: the public product website and documentation entry point.
- `cli`: the command-line interface to the review engine.
- `mcp-server`: Model Context Protocol tools for coding agents.
- `self-hosted-deployment`: installing and operating Yomorai in a customer-owned Cloudflare account with no central service.
- `verification-assurance`: requirements traceability, formal models, conformance and mutation testing, and the release verification report.

### Modified Capabilities

None — no specs exist yet.

## Impact

- **Code**: new pnpm TypeScript monorepo (`apps/*`, `packages/*`), `formal/` TLA+ models, `verification/` suites, `examples/`, `fixtures/`, `docs/`.
- **External dependencies**: GitHub App APIs (Checks, Deployments, Issues/PR comments), Cloudflare Workers, Workflows, Durable Objects / Agents SDK, Browser Run, D1, R2, Workers AI, Containers (performance runner); DeepSeek API; Playwright, Lighthouse, axe-core, pixelmatch; Vitest, fast-check, StrykerJS, TLA+ tools (Java) in CI.
- **Customers**: must create their own GitHub App and Cloudflare resources and pay their own provider usage; no Yomorai-operated service exists.
- **Licensing**: MIT.
