# Yomorai

Yomorai reviews frontend pull requests by opening the production site and the
pull request's preview deployment side by side in a real browser, comparing
what it sees (pixels, DOM, accessibility tree, behaviour, runtime errors,
Lighthouse metrics), and reporting only differences backed by stored evidence.
It works out what the pull request meant to change, so each finding is
classified as an intended change, a confirmed regression, an unintended
change, an environmental difference or inconclusive — and a deterministic gate,
not a model, has the final word on that classification. It is open source
(MIT) and self-hosted: it runs on your machine or in your own Cloudflare
account, and there is no Yomorai-operated service.

> **Status: v0.0.1, early.** The local engine and CLI work today and are
> covered by tests. The Cloudflare deployment is implemented but its runtime
> pieces (Workflows, Durable Objects, Browser Run, the container) have not yet
> been exercised end to end in a Cloudflare account. Read
> [Status and known limitations](docs/status.md) before relying on it.

## How a review works

1. A pull request event arrives (or you run the CLI). The review is bound to
   the exact head commit.
2. Nothing runs until a maintainer approves that commit (`/yomorai approve
   <sha>`, the check-run button, the dashboard or the CLI). A new push
   invalidates the approval. *(A local CLI review goes through the same
   approval step, with you recorded as the approver of the commit.)*
3. The production and preview deployments are discovered and checked.
4. The pull request's intent and affected routes are inferred from its diff,
   description and the route map (with a model, if you configure one).
5. Scenarios are planned and run in preview, then twice in production — which
   is read-only: requests that could change data are blocked.
6. Evidence is compared deterministically; a model may describe and propose,
   a fixed gate decides each classification.
7. One check run and one comment are published for that commit, never for a
   stale one. Evidence is stored content-addressed and write-once.

## Quick start (from a clone, on your machine)

Requires Node 26 and pnpm 10.

```sh
git clone <this repository> yomorai && cd yomorai
pnpm install
pnpm exec playwright install chromium

# 1. Review a bundled sample-application variant against its baseline.
#    It builds both, serves them locally and runs a full review (about 15 s here).
pnpm tsx scripts/review-variant.ts functional-regression
```

The last command printed, on our machine:

```
functional-regression succeeded  14.0s
conclusion failure partial false [] cost 0.00035
...
  2x functional | broken_modal | /products | confirmed_regression | high |
...
expected [{"category":"functional","kinds":["broken_modal"],"route":"/products","classification":"confirmed_regression"}]
prod mutating 0
```

Then review your own two URLs (`https`, or `http` on localhost):

```sh
node apps/cli/src/bin.ts review --production https://www.example.com --preview https://preview.example.com --routes /,/pricing
echo $?   # 0 clean, 1 regressions found, 2 configuration or input error, 3 incomplete
```

[`docs/quick-start.md`](docs/quick-start.md) walks through this, the
configuration file and the output.

## What runs where

| Where | What |
|---|---|
| Your machine or CI runner | The CLI (`yomorai review`), the MCP server and the GitHub Action's local mode: the same engine with local Chromium, SQLite and an evidence folder. |
| Your Cloudflare account | The optional deployment: one Worker (webhooks, API, dashboard), a Workflow per review, a Durable Object per repository and per installation, Browser Run, D1, R2, Workers AI, and a container for Lighthouse. |
| Third parties you choose | GitHub (your GitHub App), model providers you configure (none by default), a trace destination you configure (none by default). |

No Yomorai-operated service exists, and nothing is sent anywhere you did not
configure.

## Documentation

[`docs/README.md`](docs/README.md) is the index: quick start, concepts,
configuration reference, CLI, MCP server, GitHub Action, self-hosting,
architecture, security model, providers, observability, verification,
troubleshooting and status.

## Status and limitations in brief

- Implemented and tested locally: the engine, the CLI, the MCP server, the
  coordinator and budget protocols (also checked against TLA+ models), the
  production guard, the classification gate, storage and audit chain.
- Implemented but not yet run in the Cloudflare runtime: the Worker's
  Workflows, Durable Objects, Browser Run, D1/R2 bindings and the Lighthouse
  container. Their logic is tested in Node against look-alike bindings.
- Not yet verified against live model providers: model adapters are tested
  against recorded response shapes only.
- Notable gaps: human-assisted sign-in is unavailable on the deployment;
  origins are exact (no patterns), which blocks per-deployment preview
  hostnames such as Cloudflare Pages'; an authenticated scenario runs in only
  one environment. The full list is in [docs/status.md](docs/status.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
The threat model is in [docs/security/threat-model.md](docs/security/threat-model.md).

## Licence

MIT — see [LICENSE](LICENSE).
