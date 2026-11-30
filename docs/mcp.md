# MCP server

`apps/mcp` exposes reviews to coding agents over the Model Context Protocol
(stdio transport), so an agent can check a frontend change against a baseline,
read what was found, fix it and check again. Source: `apps/mcp/src/server.ts`.

```sh
node apps/mcp/src/bin.ts
```

## Backends

| Backend | When | What it does |
|---|---|---|
| local (default) | `YOMORAI_URL` and `YOMORAI_TOKEN` are not both set | Runs reviews in the server process with the same engine, coordinator, budget ledger and production guard as the CLI. Data lives in `.yomorai/data` of the working directory (or `YOMORAI_DATA_DIR`), so the CLI can read it too. |
| remote | both are set | Calls the deployment's API with that token. Permissions, approval and budgets are enforced by the deployment as for any client. `verify_change` still runs locally. |

Configuration: `yomorai.config.yaml` in the working directory, or a minimal
built-in configuration for local reviews. Authentication profiles are not used
by the MCP server.

## Tools

Every tool has a JSON-schema input and output, returns `structuredContent`
and a text rendering, and carries annotations.

| Tool | Input | Result | Read-only |
|---|---|---|---|
| `start_review` | local: `productionUrl`, `previewUrl`; remote: `repository`, `prNumber`; optional `categories`, `routes`, `viewports` | `{ reviewId, status, started, backend, message, allowlistedOrigins }`. Remote: a pull request that needs approval returns `status: "pending_approval"`, `started: false`, and nothing runs. | no |
| `get_review_status` | `reviewId` | state, stages, partial flag, conclusion, failure, finding counts, categories | yes |
| `list_findings` | `reviewId`, optional `severity[]`, `classification[]`, `category[]` | `{ total, findings[] }` | yes |
| `get_finding_evidence` | `reviewId`, `findingId`, optional `includeImages`, `includeText` | metadata, hash and verification status of each evidence item; screenshots only with `includeImages` and at most 1 MB; text only with `includeText`, redacted and cut at 6,000 characters | yes |
| `get_affected_routes` | `reviewId` | `{ uncertainty, routes[], scenarios[] }` | yes |
| `generate_test_candidates` | `reviewId`, optional `includeCode` | the candidates generated from verified scenarios; exporting needs a maintainer and is not available here | yes |
| `verify_change` | `baselineUrl`, `changedUrl`, `routes[]`, optional `viewports[]`, `categories[]` | `{ status: "clean" \| "issues" \| "incomplete", findings[], blocking, environmentalDifferences, gaps[], … }` | no |

`verify_change` runs a complete local review; allow a minute or more per route
in the client's tool timeout. `issues` means a regression, an unintended change
or an inconclusive difference; `incomplete` means the review did not finish or
covers only part of the plan, with the reason.

## Errors

A failed call has `isError: true` and
`structuredContent: { "error": { "code", "message", "retryable" } }`, with the
codes listed in [Troubleshooting](troubleshooting.md). Details of unexpected
failures go to stderr, not to the client.

## Safety

- The same coordinator, budget and production guard apply. In remote mode
  nothing runs for a pull request until it is approved for its exact commit.
- URLs must be `https`, or `http` on `localhost` / `127.0.0.1`, without
  credentials; their origins are allowlisted for that run only. The baseline
  is treated as production: requests that could change data are blocked.
- No tool returns secrets, browser storage state, credentials or stored model
  input and output; every string passes a redactor.

## Client configuration

```json
{
  "mcpServers": {
    "yomorai": {
      "command": "node",
      "args": ["/absolute/path/to/yomorai/apps/mcp/src/bin.ts"],
      "cwd": "/absolute/path/to/your/project"
    }
  }
}
```

Add `"env": { "YOMORAI_URL": "...", "YOMORAI_TOKEN": "..." }` for the remote
backend; keep the token out of shared files.

## A verification loop

1. Serve the baseline and the changed build on two local ports.
2. `verify_change { "baselineUrl": "http://localhost:4173", "changedUrl": "http://localhost:4174", "routes": ["/products"] }`
3. Read the findings; `get_finding_evidence` shows what each rests on.
4. Fix, rebuild, call `verify_change` again.

Tested by `verification/e2e/mcp.e2e.test.ts`: an MCP client connected to the
server over an in-memory transport, local backend, real browser. The stdio
entry point (`bin.ts`) is not exercised by the tests.
