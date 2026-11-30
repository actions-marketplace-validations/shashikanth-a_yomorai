# Provider research

Checked on **2026-11-30** by web search of the sources listed. Figures marked ⚠ came from sources that disagreed or could not be read directly and must be re-checked against the live page before they are used in the price table or in code (task 2.3). Nothing here is hardcoded: model IDs, limits and prices are configuration.

## Cloudflare Browser Run (formerly Browser Rendering)

| Fact | Value | Source |
|---|---|---|
| Playwright support | Generally available | https://developers.cloudflare.com/changelog/2025-09-25-br-playwright-ga-stagehand-limits/ |
| CDP endpoint usable from any environment | Yes, since 2026-04-10 | https://developers.cloudflare.com/changelog/post/2026-04-10-browser-rendering-cdp-endpoint/ |
| Workers Paid concurrent browsers | ⚠ 120 or 200 per account (changelog of 2026-08-20 says raised to 200) | https://developers.cloudflare.com/browser-run/limits/ · https://developers.cloudflare.com/changelog/post/2026-08-20-limits-increase/ |
| New browser instances | ⚠ 1–3 per second | same |
| Free plan | 10 browser-minutes per day, 3 concurrent | https://developers.cloudflare.com/browser-run/pricing/ |
| Price (Workers Paid) | 10 browser-hours/month included, then $0.09 per hour; 10 concurrent browsers (monthly average of daily peaks) included, then $2.00 each | https://developers.cloudflare.com/browser-run/pricing/ |

Consequence: a review using 10 browser-minutes costs about $0.015 beyond the included hours. Concurrency, not time, is the binding cost and limit, so the account-level limiter is required.

## Lighthouse

Lighthouse needs Node and a Chrome it can drive over CDP; it cannot run inside a Worker isolate. No official documentation was found for running Lighthouse against Browser Run's CDP endpoint (one Cloudflare MCP-client page mentions it as an example prompt only). Decision: separate Node performance runner (PERF-005); the CDP route stays behind a conformance test (task 9.4).

## Workers AI — Gemma

| Fact | Value | Source |
|---|---|---|
| Model | `@cf/google/gemma-4-26b-a4b-it` — vision, function calling, 256K context | https://developers.cloudflare.com/ai/models/@cf/google/gemma-4-26b-a4b-it/ |
| Billing | $0.011 per 1,000 neurons; 10,000 neurons/day free | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Per-token price for this model | ⚠ not found; for scale, `gemma-3-12b-it` is listed at $0.345 / $0.556 per million input / output tokens | same |
| Image input payload format | ⚠ not confirmed | to verify in task 8.1 |

## DeepSeek

| Fact | Value | Source |
|---|---|---|
| API shape | OpenAI-compatible chat completions; JSON mode via `response_format: {type: "json_object"}` (prompt must ask for JSON; can occasionally return empty content); tool calls supported | https://api-docs.deepseek.com/guides/json_mode/ · https://api-docs.deepseek.com/guides/tool_calls |
| Current model names | ⚠ reported as `deepseek-v4-flash` and `deepseek-v4-pro` (older `deepseek-chat` / `deepseek-reasoner` names may be superseded) | https://api-docs.deepseek.com/quick_start/pricing |
| Price | ⚠ conflicting third-party reports: Flash roughly $0.14–0.30 input / $0.28–1.20 output per million tokens, Pro roughly $1.3–1.7 / $3.5–4.0, with off-peak and cache-hit discounts | same (official table not readable at time of check) |

Consequence: the reasoning model ID has no default in code; `yomorai doctor` lists the provider's `/models` and fails clearly if the configured ID is absent (MODEL-002). The adapter must treat empty JSON-mode content as `invalid_model_output`.

## Cloudflare Agents SDK and Workflows

Agents handle real-time state and communication; Workflows provide durable, step-memoised execution with automatic retry and `waitForEvent` with timeouts (used for human-assisted authentication). Agents SDK added Workflows integration in v0.3.7 (2026-02-03).
Sources: https://developers.cloudflare.com/agents/concepts/workflows · https://developers.cloudflare.com/changelog/2026-02-03-agents-workflows-integration · https://blog.cloudflare.com/workflows-ga-production-ready-durable-execution/

## Not yet researched (task 2.3)

Pricing and limits for Cloudflare Containers (performance runner), D1, R2, Workflows and Durable Objects; Workers CPU and memory limits relevant to in-Worker pixel diffing; GitHub App rate limits for check-run updates.
