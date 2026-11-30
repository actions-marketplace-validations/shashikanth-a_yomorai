# Provider research

Checked on **2026-11-30** by fetching the primary sources listed (official documentation pages, the vendors' own repositories and the npm registry). Figures marked ⚠ could not be confirmed from a primary source; each one says what was tried, and must be settled by a conformance test or a re-check before it is used in the price table or in code (task 2.3). Nothing here is hardcoded: model IDs, limits and prices are configuration.

## Cloudflare Browser Run (formerly Browser Rendering)

### Limits and price

| Fact | Value | Source |
|---|---|---|
| Playwright support | Generally available | https://developers.cloudflare.com/changelog/2025-09-25-br-playwright-ga-stagehand-limits/ |
| CDP endpoint usable from any environment | Yes, since 2026-04-10. `wss://api.cloudflare.com/client/v4/accounts/{account_id}/browser-run/devtools/browser` (also `/{session_id}` and `/{session_id}/page/{target_id}`); requires `Authorization: Bearer <token>` header (token with "Browser Rendering - Edit"); `keep_alive` query parameter 10,000–1,200,000 ms | https://developers.cloudflare.com/changelog/post/2026-04-10-browser-rendering-cdp-endpoint/ · https://developers.cloudflare.com/browser-run/cdp/ |
| Workers Paid concurrent browsers | **200 per account** (Browser Sessions only). Raised 30 → 120 on 2026-04-15 and 120 → 200 on 2026-08-20. Defaults, not maximums; increases by request form | https://developers.cloudflare.com/browser-run/limits/ · https://developers.cloudflare.com/changelog/post/2026-08-20-limits-increase/ |
| Workers Paid new browser instances | **3 per second** (was 1 per second before 2026-08-20) | same |
| Workers Paid Quick Actions REST rate | 30 requests per second (HTTP 429 with `Retry-After`; JSON error code 2001) | https://developers.cloudflare.com/browser-run/limits/ |
| Browser timeout (both plans) | 60 seconds of inactivity by default; `keep_alive` extends the inactivity timeout to at most **20 minutes**. No fixed maximum session lifetime while commands keep arriving. Sessions also close when Browser Run rolls out a release | https://developers.cloudflare.com/browser-run/limits/ |
| Free plan | 10 browser-minutes per day; 3 concurrent browsers; 1 new browser every 20 seconds; 60 s browser timeout; Quick Actions 1 request per 10 seconds; `/crawl` 5 jobs/day, 100 pages per crawl | https://developers.cloudflare.com/browser-run/limits/ · https://developers.cloudflare.com/browser-run/pricing/ |
| Price (Workers Paid) | 10 browser-hours/month included, then $0.09 per hour; 10 concurrent browsers (monthly average of daily peaks) included, then $2.00 each. Browser Sessions (Playwright, Puppeteer, CDP) are charged for both hours and concurrency; Quick Actions for hours only. No separate price is listed for Live View or recordings | https://developers.cloudflare.com/browser-run/pricing/ |

Consequence: a review using 10 browser-minutes costs about $0.015 beyond the included hours. Concurrency, not time, is the binding cost and limit, so the account-level limiter is required. The limiter must also respect 3 new instances per second.

### `@cloudflare/playwright`

| Fact | Value | Source |
|---|---|---|
| Current package version | 1.4.0, published 2026-11-10 | https://registry.npmjs.org/@cloudflare/playwright |
| Upstream Playwright version tracked | **1.62.1** (release note of v1.4.0: "upgrade to playwright v1.62.1"). Earlier: v1.2.0 → Playwright 1.58.2, v1.1.0 → 1.57.0. The docs page itself does not state the version | https://github.com/cloudflare/browser-run/releases (tag `cloudflare-playwright-v1.4.0`) · https://developers.cloudflare.com/browser-run/changelog/ |
| Worker requirements | `nodejs_compat` flag; `compatibility_date` 2025-09-15 or later; concurrent connections need package v1.3.0 or later (v1.3.0+ speaks standard CDP to Browser Run) | https://developers.cloudflare.com/browser-run/playwright/ |
| Documented as not supported | Playwright Test (except assertions), Components, Firefox/Android/Electron and other Chrome versions, **Videos**. List is stated to be non-exhaustive | https://developers.cloudflare.com/browser-run/playwright/ · https://github.com/cloudflare/browser-run/blob/main/packages/playwright-cloudflare/README.md |
| Documented as supported | `tracing.start/stop`, `storageState` (including IndexedDB), session reuse via `acquire()` / `connect()` / `sessions()` / `history()` / `limits()`, `keep_alive` | https://developers.cloudflare.com/browser-run/playwright/ |
| `context.route` / `page.route` | Exposed by the port (`route`, `routeFromHAR`, `unroute`, `unrouteAll` on context and page; `Route.fulfill/continue/abort/fetch/fallback`). The upstream route test suites run against Browser Run with a few named exclusions: "should intercept by glob", "should intercept network activity from worker 2", "should disable memory cache when intercepting", "route.fulfill/continue should throw if called twice", "should fulfill intercepted response using alias", "should give access to the intercepted response", "should respect routes from browser context when using window.open". Not mentioned on the docs page | https://github.com/cloudflare/browser-run/blob/main/packages/playwright-cloudflare/src/cloudflare/wrapClientApis.ts · https://github.com/cloudflare/browser-run/blob/main/packages/playwright-cloudflare/tests/src/skipTests.ts |
| `routeWebSocket` | Exposed on page and context. Excluded upstream tests: three "should pass through the required protocol" cases. Not mentioned on the docs page | same |
| CDP sessions (`context.newCDPSession(page)`) | Supported; the official Human in the Loop example uses it to send `Cloudflare.*` commands | https://developers.cloudflare.com/browser-run/features/human-in-the-loop/ |
| `serviceWorkers: 'block'` | ⚠ **Not confirmed.** The docs page and README do not mention it, and the port's own test exclusion list skips the upstream test "browsercontext-service-worker-policy › block › blocks service worker registration" against Browser Run, with no reason given. Tried: docs page, README, repository code search, exclusion list. Treat as not working until a conformance test passes | https://github.com/cloudflare/browser-run/blob/main/packages/playwright-cloudflare/tests/src/skipTests.ts |

### Live View and Human in the Loop

| Fact | Value | Source |
|---|---|---|
| Feature | Live View (watch and control a session in real time) and Human in the Loop, both launched 2026-04-15; structured handoff added 2026-07-28. Works with sessions created through Puppeteer, Playwright or CDP | https://developers.cloudflare.com/changelog/post/2026-04-15-br-observability/ · https://developers.cloudflare.com/changelog/post/2026-07-28-human-in-the-loop/ |
| Getting a live URL | CDP command `Cloudflare.getLiveView` → `{ devtoolsFrontendUrl }`, params `targetId?`, `mode` (`"tab"`, `"full"`, `"devtools"` default), `expiresInMs?` (default 5 minutes, range 60,000–3,600,000 ms). Also REST `POST .../devtools/browser/{SESSION_ID}/live_view` (adds `guardrails`), session listing `.../json/list`, the dashboard, and the Worker binding `env.BROWSER.getLiveView(sessionId, { targetId, mode })` | https://developers.cloudflare.com/browser-run/features/live-view/ · https://developers.cloudflare.com/browser-run/reference/browser-binding-api/ |
| Security of the URL | Contains a signed JWT; "Anyone with the complete URL can access the permitted connection." A bearer credential. Expiry governs only the deadline to *start* a connection; once connected it lasts as long as the browser session | https://developers.cloudflare.com/browser-run/features/live-view/ |
| Read-only links | REST `guardrails: { "mode": "readonly" }` blocks navigation, input and script evaluation for that connection only | same |
| Structured handoff | `cdp.send("Cloudflare.handoff", { instructions, timeout?, targetId? })` → `handoffId`; instructions max 4,096 characters; timeout max **30 minutes**. Event `Cloudflare.handoffComplete` (`success`, `reason`) fires when the operator presses Done/Failed or on timeout. `Cloudflare.getHandoffState` → `active`, `handoffId`, `durationMs`. Handoff requires a live view in `mode: "tab"` | https://developers.cloudflare.com/browser-run/features/human-in-the-loop/ · https://github.com/cloudflare/browser-run/blob/main/packages/playwright-cloudflare/cloudflare-cdp.d.ts |
| Use from a Worker binding | The documented examples connect with `chromium.connectOverCDP(wss…, { headers })`; a code comment says that in a Worker `launch(env.MYBROWSER)` can be used instead | https://developers.cloudflare.com/browser-run/features/human-in-the-loop/ |
| Handoff through the Worker binding, end to end | ⚠ Not confirmed beyond that code comment. Also not documented: whether operator activity in Live View resets the 20-minute inactivity timeout, and what happens to a connected viewer when the URL expiry passes. Tried: Human in the Loop, Live View, limits and binding API pages | — |
| Stated limitation | Browser Run traffic is always identified as bot traffic, so third-party sites (login providers, CAPTCHAs) may still block the session even with a human operating it | https://developers.cloudflare.com/browser-run/features/human-in-the-loop/ |
| Session recordings | Opt-in at session acquisition (`recording: true`); rrweb DOM events, not video; 1 second to 2 hours; kept 30 days; available only after the session closes; canvas, cross-origin iframes and input contents are not captured | https://developers.cloudflare.com/browser-run/features/session-recording/ |

## Lighthouse

| Fact | Value | Source |
|---|---|---|
| Current version | 13.6.0, published 2026-10-27 (major version 13) | https://registry.npmjs.org/lighthouse |
| Node requirement | `engines.node >= 22.19`; readme: "Lighthouse requires Node 22 (LTS) or later" | https://registry.npmjs.org/lighthouse/latest · https://github.com/GoogleChrome/lighthouse/blob/main/readme.md |
| Bundled driver | `puppeteer-core ^25.16.0`, `chrome-launcher ^1.2.2` | https://registry.npmjs.org/lighthouse/latest |
| Attach to an existing browser by port | Yes. CLI `--port` and `--hostname` (default `localhost`); in the Node API `port` "Only specifies which port to use, Chrome is not launched for you" | https://github.com/GoogleChrome/lighthouse/blob/main/readme.md · https://github.com/GoogleChrome/lighthouse/blob/main/docs/readme.md |
| Attach through a Puppeteer page | Yes. `lighthouse(url, flags, config, page)`; documented with `puppeteer.connect({ browserWSEndpoint })`. Caveat: do not drive the audited tab concurrently, it causes `PROTOCOL_TIMEOUT` | https://github.com/GoogleChrome/lighthouse/blob/main/docs/puppeteer.md |
| User flows | `startFlow(page)` then `flow.navigate()`, `flow.startTimespan()` / `flow.endTimespan()`, `flow.snapshot()`, `flow.generateReport()`, `flow.createFlowResult()`. Requires a Puppeteer page. Timespan mode gives no overall performance score and no moment-based metrics such as LCP; snapshot mode gives no performance metrics. Only navigation mode yields the score | https://github.com/GoogleChrome/lighthouse/blob/main/docs/user-flows.md |
| Hardware guidance | Minimum 2 dedicated cores (4 recommended), minimum 2 GB RAM (4–8 GB recommended); avoid burstable/shared-core instances; one run at a time; median of 5 runs is twice as stable as 1 | https://github.com/GoogleChrome/lighthouse/blob/main/docs/variability.md |
| Containers | Default 64 MB `/dev/shm` crashes Chrome mid-audit; use `--headless --no-sandbox --disable-dev-shm-usage` or a larger `/dev/shm` | https://github.com/GoogleChrome/lighthouse/blob/main/docs/headless-chrome.md |
| Lighthouse against Browser Run's remote CDP endpoint | ⚠ **No evidence found.** The Browser Run CDP page lists Puppeteer and Playwright as clients and does not mention Lighthouse; the only mention in the Browser Run docs is an example prompt. The CLI `--port`/`--hostname` path cannot send the required `Authorization` header and Browser Run's discovery endpoints are session-scoped (`.../devtools/browser/{session_id}/json/version`), so only the `puppeteer.connect({ browserWSEndpoint, headers })` + `lighthouse(url, flags, config, page)` route is plausible, and it is untested. Tried: full Browser Run docs text search, CDP page, Lighthouse docs, web search | https://developers.cloudflare.com/browser-run/cdp/ |

Lighthouse needs Node and a Chrome it can drive over CDP; it cannot run inside a Worker isolate. Decision unchanged: separate Node performance runner (PERF-005); the CDP route stays behind a conformance test (task 9.4).

## Workers AI — Gemma

| Fact | Value | Source |
|---|---|---|
| Model | `@cf/google/gemma-4-26b-a4b-it` — vision, function calling, reasoning, batch; 256,000-token context | https://developers.cloudflare.com/ai/models/@cf/google/gemma-4-26b-a4b-it/ |
| Billing | $0.011 per 1,000 neurons; 10,000 neurons/day free | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Per-token price for this model | **$0.10 per million input tokens, $0.30 per million output tokens** (9,091 and 27,273 neurons per million) | https://developers.cloudflare.com/workers-ai/platform/pricing/ · model page above |
| Image input payload format | Chat-completions style. A user message's `content` is an array of parts with `type` one of `text`, `image_url`, `video_url`, `input_audio`, `file`; an image part is `{ "type": "image_url", "image_url": { "url": string, "detail"?: "auto" \| "low" \| "high" } }` | https://developers.cloudflare.com/ai/models/@cf/google/gemma-4-26b-a4b-it/sync-input.json |
| Whether `image_url.url` takes a base64 data URI, an https URL, or both; image size and count limits | ⚠ Not stated. The schema types `url` as a plain string and every usage example on the model page is text-only. Tried: model page, its JSON input schema. Verify in task 8.1 (try `data:image/png;base64,…` first) | same |
| Structured output | Schema accepts `response_format` of `{type:"text"}`, `{type:"json_object"}` or `{type:"json_schema", json_schema:{name, description?, schema?, strict?}}` | same |
| Reliability of structured output on this model | ⚠ Not confirmed. The Workers AI JSON-mode page lists six supported models and no Gemma 4 model; it also says the platform "can't guarantee that the model responds according to the requested JSON Schema", may fail with "JSON Mode couldn't be met", and does not support streaming. The adapter must validate output itself | https://developers.cloudflare.com/workers-ai/features/json-mode/ |
| Output limit | `max_completion_tokens` (`max_tokens` is deprecated); no numeric maximum is published | model page and schema above |

## DeepSeek

| Fact | Value | Source |
|---|---|---|
| Base URL | `https://api.deepseek.com` (OpenAI-compatible chat completions format). The page also lists a second base URL for an alternate message format, not used here | https://api-docs.deepseek.com/quick_start/pricing |
| Current model IDs | **`deepseek-flash`** (version DeepSeek-V4.1-Flash-1017) and **`deepseek-v4-pro`** (version DeepSeek-V4-Pro-0813). Legacy names `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are still accepted but are served by, and billed as, Flash. The page no longer lists `deepseek-chat` / `deepseek-reasoner` | same |
| Context and output | 1M-token context; maximum output 384K tokens (no default stated) | same |
| Features | JSON output and tool calls on both; vision on `deepseek-flash` only; thinking mode on both and **enabled by default** | same |
| Price per million tokens, `deepseek-flash` | Peak: cache-hit input $0.006, cache-miss input $0.30, output $1.20. Off-peak: $0.003 / $0.15 / $0.60 | same |
| Price per million tokens, `deepseek-v4-pro` | Peak: cache-hit input $0.044, cache-miss input $1.32, output $3.96. Off-peak: $0.022 / $0.66 / $1.98 | same |
| Peak hours | 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese public holidays; everything else is off-peak at half price | same |
| Concurrency limit | 2,500 (`deepseek-flash`), 500 (`deepseek-v4-pro`) | same |
| Model listing endpoint | `GET /models` → `{ "object": "list", "data": [{ "id": "deepseek-flash", "object": "model", "owned_by": "deepseek", … }, { "id": "deepseek-v4-pro", … }] }`; entries also carry `context_window`, `max_output_tokens`, modalities and capabilities | https://api-docs.deepseek.com/api/list-models |
| JSON mode | `response_format: {"type": "json_object"}`; the prompt must contain the word "json" and should show an example; set `max_tokens` high enough to avoid truncation. If the output is not valid JSON the API replaces it with whitespace, so `content` can look empty even with `finish_reason: "stop"` | https://api-docs.deepseek.com/guides/json_mode |
| Schema-constrained output (`json_schema`, strict) | ⚠ Not documented on the JSON-mode page; assume unavailable and validate client-side | same |
| Thinking mode | Toggle with `thinking: {"type": "enabled" \| "disabled"}`; default enabled at effort `high` (`reasoning_effort`). Reasoning is returned in `reasoning_content`. `temperature`, `presence_penalty`, `frequency_penalty` have no effect in thinking mode. When `tools` are sent, the `reasoning_content` of all previous turns must be passed back or the API returns 400 | https://api-docs.deepseek.com/guides/thinking_mode |
| Tool calls | Supported | https://api-docs.deepseek.com/guides/tool_calls |

Consequence: the reasoning model ID has no default in code; `yomorai doctor` lists the provider's `/models` and fails clearly if the configured ID is absent (MODEL-002). The adapter must treat empty or whitespace-only JSON-mode content as `invalid_model_output`. The price table needs a peak/off-peak dimension, and budgets should be computed at the peak rate. Because thinking is on by default, the adapter must set the thinking parameter explicitly and account for reasoning tokens as output.

## Cloudflare Agents SDK and Workflows

Agents handle real-time state and communication; Workflows provide durable, step-memoised execution with automatic retry and `waitForEvent` with timeouts (used for human-assisted authentication). Agents SDK added Workflows integration in v0.3.7 (2026-02-03).
Sources: https://developers.cloudflare.com/agents/concepts/workflows · https://developers.cloudflare.com/changelog/2026-02-03-agents-workflows-integration · https://blog.cloudflare.com/workflows-ga-production-ready-durable-execution/

### Agents SDK — minimal current API

| Fact | Value | Source |
|---|---|---|
| Package version | `agents` 0.34.1, published 2026-11-25 | https://registry.npmjs.org/agents |
| Defining an Agent | `import { Agent, routeAgentRequest } from "agents"; export class X extends Agent<Env, State> { … }`. Lifecycle hooks: `onStart(props?)`, `onRequest(request)`, `onConnect(connection, ctx)`, `onMessage(connection, message)`, `onClose(connection, code, reason, wasClean)`, `onError(connection, error)` | https://developers.cloudflare.com/agents/api-reference/agents-api/ · https://developers.cloudflare.com/agents/api-reference/websockets/ |
| Routing | `routeAgentRequest(request, env)` maps `/agents/:binding/:name` to the Agent instance named `:name`; `getAgentByName(namespace, name, options?)` returns an RPC stub after `onStart()` has run | https://developers.cloudflare.com/agents/api-reference/routing/ |
| State | `initialState`, `this.state`, `this.setState(state)` — stored in SQLite, survives restarts and hibernation, and **syncs to every connected client**. Must be JSON-serializable. Hooks: `validateStateChange(next, source)` (sync, throw to reject), `onStateChanged(state, source)`. For data clients do not need: "use SQLite with this.sql" | https://developers.cloudflare.com/agents/api-reference/store-and-sync-state/ |
| SQL | Tagged template: ``this.sql`SELECT * FROM t WHERE id = ${id}` `` (typed with ``this.sql<Row>`…` ``) | https://developers.cloudflare.com/agents/api-reference/agents-api/ |
| WebSockets | `connection.send(string)`, `connection.setState({...})` / `connection.state`, `this.broadcast(message, without?)`, `getConnections(tag?)`, `getConnection(id)`. Idle Agents hibernate with sockets open; keep anything needed after a wake in `this.state`, `connection.state` or SQLite, not class fields | https://developers.cloudflare.com/agents/api-reference/websockets/ |
| Scheduling | `this.schedule(when, callback, payload?, options?)` where `when` is seconds, a `Date` or a cron string and `callback` is the name of a method on the Agent; `this.scheduleEvery(intervalSeconds, callback, payload?, options?)`; `getScheduleById(id)`; `listSchedules(criteria?)`; `cancelSchedule(id)`. `getSchedule()` / `getSchedules()` are deprecated | https://developers.cloudflare.com/agents/api-reference/schedule-tasks/ |
| Starting a Workflow | `this.runWorkflow(workflowName, params, options?): Promise<string>` (returns the instance ID; options `{ id?, metadata?, agentBinding? }`) | https://developers.cloudflare.com/agents/api-reference/run-workflows/ |
| Workflow class | `import { AgentWorkflow } from "agents/workflows"`; `class W extends AgentWorkflow<AgentType, Params, ProgressType, Env> { async run(event: AgentWorkflowEvent<Params>, step: AgentWorkflowStep) {…} }`. Members: `this.agent`, `this.instanceId`, `this.workflowName`, `this.env`. Non-durable (may repeat on retry): `this.reportProgress()`, `this.broadcastToClients()`, `this.waitForApproval(step, options?)`. Durable: `step.do()`, `step.reportComplete()`, `step.reportError()`, `step.sendEvent()`, `step.updateAgentState()`, `step.mergeAgentState()`, `step.resetAgentState()` | same |
| Observing a Workflow | Agent callbacks `onWorkflowProgress(workflowName, instanceId, progress)`, `onWorkflowComplete(workflowName, instanceId, result?)`, `onWorkflowError(workflowName, instanceId, error)`, `onWorkflowEvent(…)`. Control: `getWorkflow(instanceId)`, `getWorkflows(criteria?)`, `getWorkflowStatus(workflowName, instanceId)`, `approveWorkflow`, `rejectWorkflow`, `terminateWorkflow`, `sendWorkflowEvent(workflowName, instanceId, event)` | same |
| Wrangler configuration | `durable_objects.bindings` for the Agent class, a `workflows` entry (`name`, `binding`, `class_name`) and `migrations: [{ tag, new_sqlite_classes: ["MyAgent"] }]` | same |
| Size limit of `this.state`, and transactional guarantees across several `setState()` calls | ⚠ Not stated on the state page. Tried: state, agents-api and scheduling pages. The underlying Durable Object limits below apply | — |

## Cloudflare Workflows

| Fact | Value | Source |
|---|---|---|
| Max steps per Workflow (Paid) | 10,000 by default, configurable up to 25,000 (Free: 1,024). `step.sleep` does not count | https://developers.cloudflare.com/workflows/reference/limits/ |
| Step result size | 1 MiB per non-stream step result; values must be serializable. JavaScript Workflows may return a `ReadableStream<Uint8Array>` for larger binary output, which counts toward instance state | https://developers.cloudflare.com/workflows/reference/limits/ · https://developers.cloudflare.com/workflows/build/workers-api/ |
| Event payload size | 1 MiB | https://developers.cloudflare.com/workflows/reference/limits/ |
| Persisted state per instance | 1 GB (Free: 100 MB) | same |
| CPU time per step (Paid) | 30 seconds by default, configurable to 5 minutes via `limits.cpu_ms`. Wall-clock per step: unlimited | same |
| Step defaults | Without a config: retries `limit: 5`, `delay: 10000` ms, `backoff: "exponential"`, `timeout: "10 minutes"`. The timeout applies per attempt. `NonRetryableError` fails the instance without retrying | https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/ |
| Maximum step timeout | ⚠ No maximum is published (docs show a 30-minute example). Tried: limits, workers-api and sleeping-and-retrying pages | — |
| `step.waitForEvent` | Default timeout 24 hours; allowed range 1 second to **365 days**. On timeout it throws and the instance fails unless caught. Event `type` allows letters, digits, `-`, `_`, up to 100 characters (no `.`). Events sent before the step is reached are buffered | https://developers.cloudflare.com/workflows/build/events-and-parameters/ |
| `step.sleep` | Up to 365 days | https://developers.cloudflare.com/workflows/reference/limits/ |
| Retention of completed instance state | 7 days by default on Paid, configurable up to 30 days (Free: 3 days) | same |
| Concurrency and rates (Paid) | 50,000 concurrent instances per account; creation 300/s per account and 100/s per Workflow (HTTP 429 beyond); 2,000,000 queued. Waiting instances do not count toward concurrency | same |
| Subrequests | 10,000 per request by default, configurable up to 10 million | same |
| Instance ID / name length | 100 / 64 characters | same |
| Price (Paid) | Requests: 10 million/month included, then $0.30 per million (one per instance; steps are not requests). CPU: 30 million ms included, then $0.02 per million ms. Storage: 1 GB-month included, then $0.20 per GB-month. Steps: 500,000/month included, then $0.80 per 100,000 (retries not counted). Step and storage billing began 2026-08-10 | https://developers.cloudflare.com/workflows/reference/pricing/ |

## Workers runtime (Paid plan)

| Fact | Value | Source |
|---|---|---|
| CPU time per HTTP request | 30 seconds by default, configurable up to 5 minutes (`limits.cpu_ms`, max 300,000). Workflow step: same figures | https://developers.cloudflare.com/workers/platform/limits/ · https://developers.cloudflare.com/workflows/reference/limits/ |
| Memory | **128 MB per isolate** on every plan. Exceeding it returns error 1102 "Worker exceeded resource limits" (outcome `exceededMemory`); in-flight requests may finish and a new isolate is created | https://developers.cloudflare.com/workers/platform/limits/ |
| Subrequests | 10,000 per invocation by default, configurable up to 10 million; 6 simultaneous outgoing connections waiting for headers | same |
| Other | Bundle 64 MiB uncompressed; startup 1 second; 128 environment variables of 5 KB; 500 Workers per account | same |
| Price | $5/month minimum; 10 million requests included then $0.30 per million; 30 million CPU-ms included then $0.02 per million; no duration charge | https://developers.cloudflare.com/workers/platform/pricing/ |

Derived, not quoted: a decoded RGBA bitmap costs width × height × 4 bytes. A 1280×800 viewport screenshot is about 4.1 MB, so two inputs plus the diff output are about 12 MB and fit easily. A 1280×8,000 full-page screenshot is about 41 MB, so two inputs plus the diff output are about 123 MB before counting the encoded PNG buffers and the decoder's working memory, which exceeds the 128 MB isolate. CPU time is not the constraint; memory is.

## Cloudflare D1

| Fact | Value | Source |
|---|---|---|
| Max database size (Paid) | 10 GB (Free: 500 MB); 1 TB storage per account, increasable; 1,000,000 databases per account | https://developers.cloudflare.com/d1/platform/limits/ |
| Row, string or BLOB size | 2,000,000 bytes (2 MB) | same |
| SQL statement length | 100,000 bytes (100 KB) | same |
| Bound parameters per query | **100** | same |
| Columns per table / arguments per SQL function | 100 / 32 | same |
| Queries per Worker invocation | 1,000 (Free: 50); a `db.batch()` call counts as one | same |
| Query duration | 30 seconds | same |
| Time Travel | 30 days (Free: 7 days) | same |
| Price (Paid) | Rows read: 25 billion/month included, then $0.001 per million. Rows written: 50 million/month included, then $1.00 per million. Storage: 5 GB included, then $0.75 per GB-month | https://developers.cloudflare.com/d1/platform/pricing/ |

## Cloudflare R2

| Fact | Value | Source |
|---|---|---|
| Price (Standard) | $0.015 per GB-month; Class A (writes, lists) $4.50 per million; Class B (reads) $0.36 per million; egress free; deletes free. Free tier: 10 GB-month, 1 million Class A, 10 million Class B per month | https://developers.cloudflare.com/r2/pricing/ |
| Limits | Object size 5 TiB; single-part upload 5 GiB; key length 1,024 bytes; object metadata 8,192 bytes; **1 write per second to the same key** (HTTP 429 `TooManyRequests` beyond) | https://developers.cloudflare.com/r2/platform/limits/ |
| Consistency | "R2 writes are strongly consistent" | https://developers.cloudflare.com/r2/api/workers/workers-api-reference/ |
| Conditional put via the Workers binding | `bucket.put(key, value, { onlyIf })` where `onlyIf` is an `R2Conditional` (`etagMatches`, `etagDoesNotMatch`, `uploadedBefore`, `uploadedAfter`) **or a `Headers` object**; "All conditional headers aside from `If-Range` are supported". When the precondition fails, `put()` returns `null` and nothing is stored | same |
| Create-if-absent via the S3 API | Documented: `If-None-Match: *` on `PutObject` (and on `CompleteMultipartUpload`) creates the object only if the key does not exist; evaluated atomically, competing writers are serialized and the losers get `412 PreconditionFailed` | https://developers.cloudflare.com/r2/api/s3/conditional-operations/ |
| Create-if-absent via the Workers binding (`onlyIf: new Headers({ "If-None-Match": "*" })` or `etagDoesNotMatch: "*"`) | ⚠ Not explicitly documented. The binding reference says `If-None-Match` is supported through `Headers` but never shows the `*` wildcard. Tried: Workers API reference, S3 conditional-operations page, full R2 docs text search. Needs a conformance test (two concurrent puts to a fresh key; exactly one non-null result) | https://developers.cloudflare.com/r2/api/workers/workers-api-reference/ |
| Integrity | `put()` accepts one of `md5`, `sha1`, `sha256`, `sha384`, `sha512` and rejects a body that does not match | same |
| Streams | A streamed body must have a known length | same |

## Cloudflare Durable Objects (SQLite storage)

| Fact | Value | Source |
|---|---|---|
| Storage per object (Paid) | 10 GB; per account unlimited (Free: 5 GB per account). At the limit, writes fail with `SQLITE_FULL`; reads and deletes still work | https://developers.cloudflare.com/durable-objects/platform/limits/ |
| Row, string, BLOB, or key+value size | 8 MB (differs from D1's 2 MB) | same |
| SQL statement length / bound parameters / columns | 100 KB / 100 / 100 | same |
| CPU per request | 30 seconds by default, configurable up to 5 minutes; each incoming request or WebSocket message resets it | same |
| Throughput | Soft limit of 1,000 requests per second per object; an overloaded object returns an error to the caller | same |
| WebSocket message size | 32 MiB (received) | same |
| Price, compute (Paid) | Requests: 1 million/month included, then $0.15 per million (WebSocket messages billed 20:1; an alarm is a request). Duration: 400,000 GB-s included, then $12.50 per million GB-s, charged at 128 MB while active; hibernating objects are not billed for duration | https://developers.cloudflare.com/durable-objects/platform/pricing/ |
| Price, SQLite storage (Paid) | Rows read: 25 billion/month included, then $0.001 per million. Rows written: 50 million included, then $1.00 per million (each `setAlarm()` is one row written). Stored data: 5 GB-month included, then $0.20 per GB-month | same |

## Cloudflare Containers

| Fact | Value | Source |
|---|---|---|
| Availability | Workers Paid plan only. Images must be `linux/amd64` | https://developers.cloudflare.com/containers/ |
| Instance types (vCPU / memory / disk) | `lite` 1/16 / 256 MiB / 2 GB · `basic` 1/4 / 1 GiB / 4 GB · `standard-1` 1/2 / 4 GiB / 8 GB · `standard-2` 1 / 6 GiB / 12 GB · `standard-3` 2 / 8 GiB / 16 GB · `standard-4` 4 / 12 GiB / 20 GB · custom up to 4 vCPU / 12 GiB / 20 GB | https://developers.cloudflare.com/containers/platform/limits/ |
| Account limits | 60 TiB memory, 15,000 vCPU and 300 TB disk running concurrently; 50 GB total image storage; image size up to the instance disk | same |
| Price (Paid) | Memory: 25 GiB-hours/month included, then $0.0000025 per GiB-second (provisioned). CPU: 375 vCPU-minutes included, then $0.000020 per vCPU-second (active usage only). Disk: 200 GB-hours included, then $0.00000007 per GB-second (provisioned). Egress: $0.025/GB with 1 TB included in North America and Europe. Worker and Durable Object usage is billed in addition | https://developers.cloudflare.com/containers/pricing/ |
| How a Worker invokes a container | Each container instance is backed by a Durable Object. Current API: a class extending `DurableObject` from `cloudflare:workers` uses `this.ctx.container` — `start({ env, entrypoint, enableInternet })`, `running`, `getTcpPort(port).fetch(request)`, `monitor()`, `signal()`, `destroy()`, `setInactivityTimeout(ms)`, `exec()`. The Worker calls `env.MY_CONTAINER.getByName(name).fetch(request)`. Wrangler: a `[[containers]]` entry (`class_name`, `image`, `instance_type`, `max_instances`) plus the Durable Object binding with SQLite storage | https://developers.cloudflare.com/containers/ · https://developers.cloudflare.com/containers/api/durable-object-container/ |
| `Container` class from `@cloudflare/containers` | **Deprecated.** "The `@cloudflare/containers` package is deprecated." (npm latest is 0.3.7.) The migration guide maps `defaultPort`/`fetch()` → `getTcpPort(port).fetch()`, `startAndWaitForPorts()` → an application readiness check, `sleepAfter` → `setInactivityTimeout()`, `getContainer(binding, name)` → `binding.getByName(name)`. Note: the old class allowed Internet access by default; `start()` does not unless `enableInternet: true` | https://developers.cloudflare.com/containers/guides/migrate-to-durable-object-container-api/ · https://registry.npmjs.org/@cloudflare/containers |
| Cold start | "Container cold starts can often be in the 1-3 second range", depending on image size and startup work | https://developers.cloudflare.com/containers/faq/ |
| Lifetime and disk | No fixed maximum runtime; idle shutdown via `setInactivityTimeout()`. Disk is ephemeral. No swap; an out-of-memory instance is stopped and its Durable Object must start it again. No autoscaling yet | same |
| Usable from Workflows | ⚠ No documented example. The Containers overview advertises "Workflow and Queue integrations" among its examples, but the examples index contains no Workflow example. Since invocation is an ordinary Durable Object binding call, a Workflow step should be able to call `env.BINDING.getByName(name).fetch()`, but this is inference. Tried: full Containers docs text search, examples index, web search | https://developers.cloudflare.com/containers/examples/ |
| Headless Chromium + Lighthouse in a container | ⚠ No official example found. Sizing by Lighthouse's own guidance (minimum 2 dedicated cores and 2 GB, 4–8 GB recommended) rules out `lite`, `basic`, `standard-1` and `standard-2` (all below 2 vCPU); `standard-3` (2 vCPU, 8 GiB) is the smallest predefined type that meets it. Chrome must run with `--no-sandbox --disable-dev-shm-usage`. Tried: Containers docs text search for Chrome/Chromium/Lighthouse/Puppeteer, web search | https://developers.cloudflare.com/containers/platform/limits/ · https://github.com/GoogleChrome/lighthouse/blob/main/docs/variability.md |

Derived cost of one 60-second run on `standard-3` beyond the included amounts: memory 8 GiB × 60 s × $0.0000025 = $0.0012; CPU at most 2 vCPU × 60 s × $0.00002 = $0.0024; disk 16 GB × 60 s × $0.00000007 ≈ $0.00007. About $0.004 per run-minute.

## GitHub

| Fact | Value | Source |
|---|---|---|
| Primary rate limit, App installation token | 5,000 requests/hour minimum; +50/hour for each repository or organization user beyond 20, capped at 12,500/hour; 15,000/hour for installations on Enterprise Cloud organizations | https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api |
| Secondary rate limits | Max 100 concurrent requests; 900 points per minute per REST endpoint (GET/HEAD/OPTIONS = 1 point; POST/PATCH/PUT/DELETE = 5 points, so about 180 mutations per minute); 90 s CPU per 60 s; content creation 80 requests per minute and 500 per hour | same |
| Headers and practice | `x-ratelimit-limit`, `-remaining`, `-used`, `-reset` (UTC epoch seconds), `-resource`; honour `retry-after`. Make requests serially; wait at least one second between mutative requests; a `304` to a conditional request does not count against the primary limit | same · https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api |
| Check-run update limit | No check-run-specific rate limit is published; the general limits above apply. "GitHub limits the number of check runs with the same name to 1000" (older ones are deleted) | https://docs.github.com/en/rest/checks/runs |
| Check-run output | `output.summary` (required) and `output.text`: "Maximum length: 65535 characters" each; `output.title` required, no maximum stated | same |
| Annotations | Max 50 per request; further `PATCH` requests append. `message` and `raw_details` up to 64 KB; `title` up to 255 characters | same |
| Check-run actions | At most 3; `label` 20 characters, `description` 40, `identifier` 20. Clicking one sends `check_run` with action `requested_action` to the app | same |
| Who may write checks | Only GitHub Apps: "Write permission for the REST API to interact with checks is only available to GitHub Apps." Permission: Checks (write) | same · https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps |
| Issue comment maximum length | ⚠ **Not stated in the REST documentation.** The "Issue comments" reference describes `body` only as "The contents of the comment." Third-party reports quote the API validation error "Body is too long (maximum is 65536 characters)", and a community limits list reports a 262,144-byte cap. Tried: REST issue-comments reference, web search. Until confirmed, keep comments under 65,000 characters and well under 262,144 bytes | https://docs.github.com/en/rest/issues/comments |
| Issue comment side effects | "Creating content too quickly using this endpoint may result in secondary rate limiting"; the create endpoint triggers notifications (edits do not carry that note) | same |
| Collaborator permission endpoint | `GET /repos/{owner}/{repo}/collaborators/{username}/permission` → `permission` (legacy base roles `admin`, `write`, `read`, `none`; `maintain` is reported as `write`, `triage` as `read`), `role_name` (the assigned role including custom roles, highest across sources), `user` (nullable; `user.permissions` has booleans `pull`, `push`, `admin` and optional `triage`, `maintain`). Requires Metadata (read) | https://docs.github.com/en/rest/collaborators/collaborators · https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps |
| Webhook `pull_request` | Requires Pull requests (read). Actions include `opened`, `synchronize`, `reopened`, `closed`, `edited`, `ready_for_review`, `converted_to_draft`, `labeled`, `unlabeled` | https://docs.github.com/en/webhooks/webhook-events-and-payloads |
| Webhook `issue_comment` | Requires Issues (read). Actions `created`, `edited`, `deleted`, `pinned`, `unpinned`. Pull-request conversation comments arrive as this event | same |
| Webhook `deployment_status` | Requires Deployments (read). Fired when a deployment status is created; statuses with state `inactive` do not fire it | same |
| Webhook `check_run` | Requires Checks (read). Actions `created`, `completed`, `rerequested`, `requested_action`. Only the app asked to act receives `requested_action` / `rerequested` | same |
| Webhooks `installation`, `installation_repositories` | Delivered to every App by default; cannot be subscribed to manually | same |
| Webhook payload cap | 25 MB; larger payloads are not delivered | same |
| Permissions for the REST calls used | Create/update issue comment: listed under both Issues and Pull requests (write). Create/update check run: Checks (write). Get pull request: Pull requests (read), also listed under Contents (read). List pull request files: Pull requests (read). Get contents: Contents (read). Deployments and their statuses: Deployments (read). Create commit status: Commit statuses (write) | https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps |

Minimum App permission set implied: Metadata (read), Pull requests (write), Issues (write, for the `issue_comment` subscription), Checks (write), Deployments (read), Contents (read).

## Still unconfirmed

Every row above marked ⚠, in one place:

1. `serviceWorkers: 'block'` under `@cloudflare/playwright` (upstream test is excluded against Browser Run).
2. Human-in-the-Loop handoff driven entirely through the Worker binding; whether Live View activity resets the 20-minute inactivity timeout.
3. Lighthouse driving a Browser Run session over the remote CDP endpoint.
4. Gemma image URL form (data URI vs https), image limits, and reliability of `json_schema` output on that model.
5. DeepSeek schema-constrained output.
6. Maximum Workflows step timeout.
7. Agents SDK state size limit and multi-call transactional guarantees.
8. R2 create-if-absent (`If-None-Match: *`) through the Workers binding rather than the S3 API.
9. Containers invoked from a Workflow step; Chromium + Lighthouse in a container.
10. GitHub issue comment maximum length.

## Consequences for the design

Checked against the assumptions currently made in the project.

**(a) Scenario browsing runs with `@cloudflare/playwright` inside a Workflow step.** Not contradicted, but constrained:
- The default step timeout is 10 minutes per attempt and the default retry policy is 5 retries with exponential backoff. A browsing step must set its own `timeout` and a low retry `limit`, otherwise a failure re-runs the whole scenario up to five more times, spending browser time and repeating side effects on the target site.
- A step result is limited to 1 MiB, so screenshots, traces and HAR files must be written to R2 inside the step and only keys returned.
- A browser handle cannot cross a step boundary. Either one scenario is one step, or the step stores the session ID and the next step reconnects, which only works within the inactivity window (`keep_alive`, at most 20 minutes) and until Browser Run's next release rollout.
- Video recording is unsupported (use tracing or rrweb session recordings). `serviceWorkers: 'block'` is unconfirmed and its upstream test is excluded, so any design that relies on blocking service workers to keep `context.route` interception complete needs a conformance test and a fallback. A few route and `routeWebSocket` cases are also excluded upstream.
- The step runs in a 128 MB isolate, so large artifacts must be streamed, not buffered.
- Account limits to encode in the limiter: 200 concurrent browsers, 3 new browsers per second.

**(b) Pixel diff with pixelmatch + pngjs runs inside a Worker.** Contradicted for large images. The 128 MB isolate limit holds viewport-sized screenshots comfortably but not tall full-page captures (about 123 MB of raw bitmaps for a 1280×8,000 pair plus diff). Required: cap screenshot dimensions (viewport-sized, or tile tall pages into bands diffed one at a time), reject oversize inputs before decoding, and move oversize diffs to the Node performance runner. CPU time (30 s default, 5 minutes maximum) is not the constraint.

**(c) Lighthouse runs in a Cloudflare Container.** Feasible, with three corrections:
- The `Container` class from `@cloudflare/containers` is deprecated; use a `DurableObject` subclass with `this.ctx.container` and `getByName()`. Outbound Internet access must be requested explicitly (`enableInternet: true`).
- Instance size must be at least `standard-3` (2 vCPU, 8 GiB) to meet Lighthouse's hardware guidance; smaller types fall below 2 cores and will produce unstable scores. Run one audit per instance at a time. Chrome needs `--no-sandbox --disable-dev-shm-usage`.
- The image must be `linux/amd64` with Node 22.19 or later (Lighthouse 13.6.0). Cold start is quoted at 1–3 seconds but grows with image size, and a Chrome image is large. Calling the container from a Workflow step is undocumented and needs a conformance test.
- Timespan-mode user flows give no performance score and no LCP; only navigation mode does, which limits what "performance during a scenario" can report.

**(d) One Durable Object (Agents SDK) per repository holds review state and budget ledger.** Not contradicted. Refinements:
- `this.setState()` replaces the state value and broadcasts it to every connected client. The budget ledger and anything not meant for clients belong in `this.sql` tables, not in `this.state`.
- Limits per object: 10 GB storage, 8 MB per row, 100 bound parameters per query, soft 1,000 requests per second. A very active repository is serialized through one object, which suits a ledger.
- The Agent starts and observes reviews with `runWorkflow()` and the `onWorkflow*` callbacks. `reportProgress()` is not durable and may repeat on retry, so ledger debits must be issued from durable step calls or made idempotent by key.

**(e) D1 holds metadata, R2 holds evidence under content-hash keys with write-once semantics.** Not contradicted; one item unconfirmed:
- D1: 10 GB per database, 2 MB per row, 100 KB per statement and **100 bound parameters per query**. Bulk inserts and `IN (…)` lists must be chunked. Evidence blobs must not be stored in D1.
- R2: create-if-absent is documented for the S3 API (`If-None-Match: *`, atomic, losers get 412). Through the Workers binding only the general statement "all conditional headers aside from `If-Range` are supported" exists, so `onlyIf: new Headers({ "If-None-Match": "*" })` needs a conformance test before it is relied on. Because keys are content hashes, a lost race rewrites identical bytes, and passing the `sha256` option to `put()` makes R2 reject any body that does not match its key. Writes to one key are limited to 1 per second, so retries must back off.

**(f) Human-assisted login uses a Browser Run live session.** Supported as a documented feature, with limits that shape the flow:
- A handoff lasts at most 30 minutes and a live URL must be opened within at most 1 hour (default 5 minutes). The browser session itself dies after at most 20 minutes of inactivity. A Workflow `waitForEvent` can wait up to 365 days, but the browser cannot, so the human-wait window must be bounded at 30 minutes or less and the flow must restart the login from scratch after a timeout.
- Whichever code holds the CDP session must stay alive to receive `Cloudflare.handoffComplete`. If that is a Workflow step, its timeout must be raised above the 10-minute default and its retries disabled.
- The live URL is a bearer credential. It must be delivered only to an authorized collaborator over a private channel, never written into a pull-request comment or check-run output, and given the shortest workable expiry.
- Browser Run traffic is always flagged as bot traffic, so some identity providers will refuse the login even with a human at the controls. This needs a clear failure state.
- Driving the handoff through the Worker binding (rather than the remote CDP endpoint) rests on a single code comment and needs a conformance test.
