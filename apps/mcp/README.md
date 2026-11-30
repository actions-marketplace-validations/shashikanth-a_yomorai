# yomorai-mcp (Model Context Protocol server)

Exposes reviews to coding agents over the stdio transport, so an agent can
check a frontend change against a baseline, read what was found, fix it and
check again.

```sh
node apps/mcp/src/bin.ts
```

## Backends

| Backend | When | What it does |
| --- | --- | --- |
| local (default) | `YOMORAI_URL` and `YOMORAI_TOKEN` are not both set | Runs reviews in this process with the same engine, coordinator, budget ledger and production guard as the CLI. Reviews and evidence live in `.yomorai/data` of the working directory (or `YOMORAI_DATA_DIR`), so the CLI can read them too. |
| remote | `YOMORAI_URL` and `YOMORAI_TOKEN` are set | Calls the deployment's API with that token. Permissions, approval and budgets are enforced by the deployment exactly as for any other client. `verify_change` still runs locally. |

The configuration is `yomorai.config.yaml` in the working directory when there
is one; otherwise a minimal built-in configuration is used for local reviews.

## Tools

Every tool has a JSON-schema input and output, returns `structuredContent`
and a text rendering, and carries annotations.

| Tool | Input | Result | Read-only |
| --- | --- | --- | --- |
| `start_review` | local: `productionUrl`, `previewUrl`; remote: `repository`, `prNumber`; optional `categories`, `routes`, `viewports` | `{ reviewId, status, started, backend, message, allowlistedOrigins }`. Local: returns once the review exists and is running. Remote: a pull request that needs approval returns `status: "pending_approval"`, `started: false`, and nothing is executed. | no |
| `get_review_status` | `reviewId` | `{ status, terminal, partial, conclusion, failure, stages, findingCounts, categories, repository, prNumber, headSha }` | yes |
| `list_findings` | `reviewId`, optional `severity[]`, `classification[]`, `category[]` | `{ total, findings[] }` with id, category, kind, classification, severity, confidence, route, viewport, summary, explanation, recommended action | yes |
| `get_finding_evidence` | `reviewId`, `findingId`, optional `includeImages`, `includeText` | `{ finding, supported, evidence[], notes[] }`: metadata, hash and verification status (`verified`, `integrity_failed`, `expired`, `missing`) of each item. Screenshots are attached as image content only with `includeImages` and only when at most 1 MB. Text evidence is included only with `includeText`, redacted and truncated to 6,000 characters with a note. | yes |
| `get_affected_routes` | `reviewId` | `{ uncertainty, routes[], scenarios[] }` | yes |
| `generate_test_candidates` | `reviewId`, optional `includeCode` | `{ candidates[] }`: the candidates generated from the review's verified scenarios, with self-check result and state. Exporting them needs a maintainer's approval and is not available through MCP. | yes |
| `verify_change` | `baselineUrl`, `changedUrl`, `routes[]`, optional `viewports[]`, `categories[]` | `{ status: "clean" \| "issues" \| "incomplete", findings[], blocking, environmentalDifferences, gaps[], reviewId, incompleteReason, allowlistedOrigins, notes }` | no |

`verify_change` runs a complete local review and can take a minute or more per
route; set the client's tool timeout accordingly. It sends progress
notifications when the client supplies a progress token. `issues` means a
regression, an unintended change or an inconclusive difference was found;
`incomplete` means the review did not finish or covers only part of what was
planned, with the reason.

## Errors

A failed call has `isError: true`, a text message, and
`structuredContent: { "error": { "code", "message", "retryable" } }`. Codes are
the stable error codes of the API: `not_found`, `not_authorized`,
`invalid_input`, `invalid_config`, `budget_exhausted`,
`preview_not_found_for_sha`, `deployment_not_ready`, `provider_unavailable`,
`model_unavailable`, `schema_out_of_date`, `evidence_integrity_failed`,
`internal`, and the others in `ErrorCode`. An unknown review is `not_found`
with `retryable: false`. Details of an unexpected failure are written to
stderr, not returned.

## Safety

- Reviews started here go through the same coordinator, budget and production
  guard as any other review. In remote mode nothing runs for a pull request
  until it is approved for that exact commit.
- URLs must be `https`, or `http` on `localhost` / `127.0.0.1`, without
  credentials. Their origins are added to the allowlists of that run only, and
  the result lists them. The baseline is treated as production: requests that
  would change data are blocked there.
- No tool returns secrets, browser storage state or credentials. Every string
  in a result passes a redactor that removes configured secret values and
  secret-shaped text; stored model input and output is never returned.
- Tool descriptions describe the tool and nothing else.

## Environment variables

| Variable | Used for |
| --- | --- |
| `YOMORAI_URL`, `YOMORAI_TOKEN` | Select the remote backend. |
| `YOMORAI_DATA_DIR` | Local data directory (default `.yomorai/data`). |
| Model keys, trace settings | As for the CLI; models in the configuration are used when their keys are present. |

## Client configuration

Most MCP clients accept a server entry of this form:

```json
{
  "mcpServers": {
    "yomorai": {
      "command": "node",
      "args": ["/absolute/path/to/Yomorai/apps/mcp/src/bin.ts"],
      "cwd": "/absolute/path/to/your/project",
      "env": {
        "YOMORAI_URL": "https://yomorai.example.workers.dev",
        "YOMORAI_TOKEN": "<api token>"
      }
    }
  }
}
```

Leave `env` out to use the local backend.

## A verification loop

1. Serve the baseline (for example the main branch) and the changed build on two local ports.
2. `verify_change { "baselineUrl": "http://localhost:4173", "changedUrl": "http://localhost:4174", "routes": ["/products"] }`
3. Read the findings; `get_finding_evidence` shows what each one rests on.
4. Change the code, rebuild, and call `verify_change` again: the finding is gone when the regression is fixed.
