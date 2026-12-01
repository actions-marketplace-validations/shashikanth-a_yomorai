# AGENTS.md

Instructions for coding agents working on this repository. People: read
[CONTRIBUTING.md](CONTRIBUTING.md); everything here is consistent with it.

## What this is

Yomorai reviews frontend pull requests: it opens production and the preview
deployment in real browsers, compares them, and classifies every difference.
A pnpm monorepo, TypeScript throughout, Node 26.

- `packages/`: the engine (`engine`, `core`, `browser`, `analysis-*`, `intent`, `schemas`, `storage`, ...). Portable: no Cloudflare imports outside `adapters-cloudflare`.
- `apps/`: `cli`, `mcp` (MCP server), `worker` (Cloudflare), `web` (dashboard), `landing`, `perf-runner` (Lighthouse container), `github-action`, `sample-app` (the shop the tests review).
- `openspec/`: requirements. Every requirement has an ID such as `LIFE-004`.
- `formal/`: TLA+ models of the critical protocols, checked with TLC.
- `verification/`: acceptance, contract, property, integration, adversarial and e2e tests, the traceability report and the release gate.

## Commands

```sh
pnpm install
pnpm typecheck                    # tsgo
pnpm lint                         # oxlint and package boundaries
pnpm fmt                          # oxfmt
pnpm test                         # bun test: every suite but e2e (about 1.5 min)
pnpm test e2e                     # real Chromium against the sample app (needs: pnpm exec playwright install chromium)
pnpm test --affected origin/main  # only the tests your change can reach
pnpm test --files path/to/x.test.ts
pnpm tlc                          # TLA+ models (Java 11+)
pnpm verify                       # everything CI checks, then the release gate (about 7 min)
```

Run the narrowest command that covers your change first; run `pnpm verify`
before you call a change done.

## Rules

1. **Behaviour changes start in `openspec/`**: a change with a proposal and spec deltas, then code.
2. **Tag tests with requirement IDs** in the title: `it('[LIFE-004] ignores a duplicate delivery', ...)`. A requirement counts as verified only through tagged tests that passed.
3. **Change the model with the code.** Approval, execution, budget, isolation, classification or cache logic changes need the matching `formal/` model changed and `pnpm tlc` green.
4. **Deterministic first.** Models describe and propose; deterministic code decides a classification. Never move a decision into a prompt.
5. **No invented evidence.** What was not observed is an evidence gap, never a pass or a fail.
6. **Secrets never reach logs, evidence, reports or prompts.** New data paths to a model go through the allowlisted projection and the redactor.
7. **Typed boundaries.** Data crossing a package or network boundary is validated with a schema from `packages/schemas`.
8. **Do not weaken a test or a gate to make it pass.** A timing test that fails under load is a scheduling problem or a real defect; find out which.

## Commits and pull requests

- Imperative subject line; a body that says why.
- **No tool attribution in commit messages**: no `Co-Authored-By` trailers for tools, no "generated with" footers.
- Disclose AI assistance in the pull request description (the template has a line for it).
