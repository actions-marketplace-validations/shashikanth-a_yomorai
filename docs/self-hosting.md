# Self-hosting on Cloudflare

A deployment is one Worker in **your** Cloudflare account, talking to **your**
GitHub App. Nothing is operated by Yomorai. This page lists every resource,
permission and secret, and how to install, check, upgrade and roll back.

> **Read first.** The deployment has not yet been run end to end in a
> Cloudflare account. Its logic is tested in Node against look-alike bindings
> (`verification/conformance/worker.integration.test.ts`); the Workers runtime
> pieces are not. Two gaps in the guided installation are described below
> ([database schema](#4-database-schema) and [`SESSION_SECRET`](#secrets)).
> See [Status](status.md).

## Guided installation

```sh
node apps/cli/src/bin.ts init --cloudflare --dry-run
```

prints the GitHub App manifest and every step without running anything (this
was run for this page). Without `--dry-run`, pass `--worker-url
https://yomorai.<your-subdomain>.workers.dev`; each step that creates a cloud
resource asks first (`--yes` skips the questions). The steps, in order:

1. Create the GitHub App from the manifest (manual; see below).
2. `wrangler d1 create yomorai` — copy the printed `database_id` into
   `apps/worker/wrangler.jsonc`.
3. `wrangler r2 bucket create yomorai-evidence`.
4. `wrangler secret put` for `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
   `GITHUB_WEBHOOK_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
   `YOMORAI_PROFILE_KEY`.
5. Model API keys, if you configure models (manual).
6. `wrangler d1 migrations apply yomorai --remote` — **see the warning in
   [Database schema](#4-database-schema)**.
7. `wrangler deploy`.
8. `yomorai doctor --url <worker url>`.

All `wrangler` commands run in `apps/worker`. The manual equivalent follows.

## 1. GitHub App

Create the App from the manifest that `init --cloudflare` writes to
`.yomorai/github-app-manifest.json`: open
`https://github.com/settings/apps/new` (or
`https://github.com/organizations/<org>/settings/apps/new`) and submit it.
GitHub returns the App id, a private key, the webhook secret and an OAuth
client id and secret. The webhook URL is `https://<worker>/webhooks/github`,
the callback URL `https://<worker>/auth/github/callback`. The App is private.

### Permissions

The default manifest (`appManifest({ variant: 'default' })` in
`packages/github/src/manifest.ts`) requests exactly these:

<!-- BEGIN permissions -->
| Permission | Access | Why |
|---|---|---|
| `checks` | `write` | Publish one check run per reviewed commit, with the approval button. Only GitHub Apps can write checks. |
| `pull_requests` | `write` | Read the pull request, its files and diff; receive `pull_request` events. Comments on pull requests are also listed under this permission. |
| `issues` | `write` | Receive `issue_comment` events (maintainer commands such as `/yomorai approve <sha>`) and create or update the single consolidated review comment. |
| `contents` | `read` | Read the configuration file from the default branch and the source files the route analysis needs. |
| `deployments` | `read` | Find preview deployments of the head commit and receive `deployment_status` events. |
| `metadata` | `read` | Mandatory for every App; also needed to read a collaborator's permission when someone approves. |
<!-- END permissions -->

The `test-export` variant differs only in `contents: write`, which opening a
pull request with exported test candidates requires. Use it only if you want
that; nothing else needs write access to code. Nothing pushes to existing
branches.

### Events

<!-- BEGIN events -->
| Event | Used for |
|---|---|
| `pull_request` | Create reviews; a new head commit supersedes the old review and its approval |
| `issue_comment` | `/yomorai approve <sha>`, `/yomorai review`, `/yomorai cancel`, `/yomorai revoke` |
| `check_run` | The approval button on the check run |
| `deployment_status` | Learn that a preview deployment became ready |
<!-- END events -->

## 2. Cloudflare resources and bindings

Declared in `apps/worker/wrangler.jsonc` (Workers Paid plan: Containers and
the higher Browser Run limits need it).

| Binding | Kind | Used for |
|---|---|---|
| `DB` | D1 database | Reviews, findings, evidence records, usage, audit log, configuration versions, API token hashes, encrypted authentication profiles. Replace the placeholder `database_id`. |
| `EVIDENCE` | R2 bucket | Evidence objects at `evidence/sha256/<hash>`, written once; review inputs under `review-inputs/` while a review runs |
| `BROWSER` | Browser Run | The browsers that open production and preview |
| `AI` | Workers AI | Only for a `workers-ai` model when no `CLOUDFLARE_API_TOKEN` is set |
| `REPO_AGENT` | Durable Object `RepoAgent` (SQLite) | One per repository: the single writer of review state, approvals and publication decisions |
| `LEDGER` | Durable Object `LedgerObject` (SQLite) | One per installation: the budget ledger |
| `PERF_RUNNER` | Durable Object with a container `PerfRunner` | The Lighthouse runner, `standard-3`, at most 2 instances |
| `REVIEW_WORKFLOW` | Workflow `ReviewWorkflow` | One instance per review |
| `ASSETS` | Static assets | The dashboard, built from `apps/web` to `apps/web/dist` |
| cron `17 3 * * *` | Trigger | Daily retention run |

Variables (`vars`, not secret): `DASHBOARD_URL`, `CORS_ORIGINS`,
`CLOUDFLARE_ACCOUNT_ID`, `PERF_RUNNER_URL`, `LANGFUSE_BASE_URL`,
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `YOMORAI_PROFILE_KEY_VERSION`. Each is
explained in [`apps/worker/README.md`](../apps/worker/README.md).

## 3. Secrets

Set each with `wrangler secret put <NAME>` in `apps/worker`. None belongs in a
file. The Worker reads them only from its environment.

| Secret | Needed | Purpose |
|---|---|---|
| `GITHUB_APP_ID` | always | Signs the App's JWT |
| `GITHUB_APP_PRIVATE_KEY` | always | Exchanged for short-lived installation tokens |
| `GITHUB_WEBHOOK_SECRET` | always | Verifies `X-Hub-Signature-256` before a webhook body is parsed |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | always | Dashboard sign-in |
| `SESSION_SECRET` | always | At least 32 random characters; encrypts the dashboard session cookie. **`init --cloudflare` does not set it**, and the Worker refuses API requests until it is set: run `wrangler secret put SESSION_SECRET` yourself. |
| `YOMORAI_PROFILE_KEY` | for authentication profiles | 64 hex characters (32 bytes); AES-256-GCM key for stored credentials |
| `DEEPSEEK_API_KEY` | for a `deepseek` model | |
| `MODEL_API_KEY` (or the name in `apiKeySecret`) | for an `openai-compatible` model | |
| `CLOUDFLARE_API_TOKEN` | optional | Workers AI over REST, and required for `cloudflare-pages` / `cloudflare-workers` discovery |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `OTEL_EXPORTER_OTLP_HEADERS` | optional | [Trace export](observability.md) |
| `PERF_RUNNER_TOKEN` | for performance analysis | At least 16 characters; passed to the container as `RUNNER_TOKEN`. Without it performance is reported as not measured. **Also not set by `init --cloudflare`.** |

<a id="secrets"></a>Generate random values locally, for example
`openssl rand -hex 32`, and paste them when `wrangler` asks.

## 4. Database schema

The schema is defined in TypeScript (`packages/storage/src/migrations.ts`,
currently version 1) and shared by D1 and local SQLite. The Worker answers
**503 `schema_out_of_date`** on every API and webhook route until the database
is at the version it needs, and `/healthz` reports both versions.

**Known gap.** The repository contains no SQL migration files, so the step
`wrangler d1 migrations apply yomorai --remote` that `init --cloudflare` runs
has nothing to apply, and the Worker does not migrate D1 itself. Until that is
fixed, apply the schema to the **empty** database by hand:

```sh
node_modules/.bin/tsx docs/scripts/d1-schema.ts > /tmp/yomorai-schema.sql
cd apps/worker && wrangler d1 execute yomorai --remote --file /tmp/yomorai-schema.sql
```

`docs/scripts/d1-schema.ts` prints every migration statement and the
`schema_version` row. Its output was applied to local SQLite (19 tables, 5
triggers, version 1, append-only audit table enforced); it has **not** been
run against D1.

## 5. Deploy

```sh
pnpm --filter @yomorai/web build            # the dashboard assets
cd apps/worker && wrangler deploy
```

Building the container image needs Docker. `wrangler deploy
--containers-rollout=none` deploys without it; performance analysis then needs
`PERF_RUNNER_URL` pointing at a runner hosted elsewhere. To check that the
Worker bundles without deploying:

```sh
wrangler deploy --dry-run --outdir /tmp/yomorai-worker --containers-rollout=none
```

Then install the GitHub App on the repositories to review and add a
`yomorai.config.yaml` to their default branch ([reference](configuration.md)).

## 6. Check the installation

```sh
node apps/cli/src/bin.ts doctor --url https://yomorai.<your-subdomain>.workers.dev
```

The `deployment` check calls `/healthz` and fails when the deployment is
unhealthy or its schema is behind. The `model:*` checks probe each configured
model with the keys in **your local** environment, not the Worker's.

## 7. Upgrades and rollback

- Upgrade: pull the new release, apply any new migrations, `wrangler deploy`.
  Migrations are ordered and forward-only; each is applied with its
  `schema_version` row in one transaction.
- A Worker whose database is behind refuses to serve (503
  `schema_out_of_date`) rather than run against the wrong schema.
- Rollback: `wrangler rollback` to the previous Worker version. A previous
  version runs against a newer schema only if that schema is not behind what
  it expects (`current >= expected`); migrations within v0.0.x are meant to be
  additive.
- Rotating `YOMORAI_PROFILE_KEY` makes stored authentication profiles
  unreadable; change `YOMORAI_PROFILE_KEY_VERSION` and store the credentials
  again. Changing `SESSION_SECRET` signs everyone out.

## 8. The performance runner

Lighthouse needs Node and a Chrome it controls, so it cannot run in a Worker.
It runs in a container built from `apps/perf-runner/Dockerfile` (Node 26 with
Chromium, unprivileged user), invoked through the `PerfRunner` Durable Object.

- Instance type `standard-3` (2 vCPU, 8 GiB): the smallest that meets
  Lighthouse's guidance of two dedicated cores. One audit at a time.
- `POST /measure` requires `Authorization: Bearer <PERF_RUNNER_TOKEN>` and
  refuses any URL whose origin is not in its `ALLOWED_ORIGINS` (403
  `origin_not_allowed`).
- Settings are Lighthouse's desktop and mobile presets, identical for both
  environments; measurements with different settings are never compared.
- Alternatively host the runner anywhere (`docker run …`, see
  [`apps/perf-runner/README.md`](../apps/perf-runner/README.md)) and set
  `PERF_RUNNER_URL`.
- The option of running Lighthouse against Browser Run over CDP is disabled
  (`CDP_PROVIDER_ENABLED = false`): it has not been verified.

## Cost model

Every metered operation reserves its estimated maximum cost against the
review, repository and installation budgets before it starts, and settles
with the actual usage. Usage is priced with a dated price table; you can
replace it with `budgets.prices` in the configuration. The built-in table
(`DEFAULT_PRICES` in `packages/core/src/budget.ts`):

| Meter | Price | Source (checked 2026-11-30) |
|---|---|---|
| Browser time | $0.09 per browser-hour | Browser Run pricing, beyond 10 included hours a month |
| Performance runner time | $0.25 per hour | Derived from Containers pricing for `standard-3` (about $0.004 per run-minute beyond included amounts), rounded up |
| Evidence storage | $0.015 per GB-month | R2 Standard storage |
| `@cf/google/gemma-4-26b-a4b-it` | $0.10 / $0.30 per million input / output tokens | Workers AI pricing |
| `deepseek-flash` | $0.30 / $1.20 per million input / output tokens | DeepSeek pricing, peak rate, cache-miss input |
| `deepseek-v4-pro` | $1.32 / $3.96 per million input / output tokens | same |
| any other model | $5 / $15 per million input / output tokens | deliberately high, so an unpriced model cannot look free |

Sources and the full research are in
[research/providers.md](research/providers.md). What the table does **not**
model: included free allowances, Browser Run's concurrency charge ($2.00 per
concurrent browser beyond 10, monthly average of daily peaks), the Workers
Paid base fee ($5 a month), Workflows, Durable Object, D1 and R2 operation
charges, and DeepSeek's off-peak discount. Treat reported costs as an
estimate of the metered parts, not a bill. In the local runs on this page a
review of one route cost about $0.0003 of browser time.
