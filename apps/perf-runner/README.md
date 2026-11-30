# Performance runner

Runs Lighthouse against a URL and returns the measurement the performance
analysis compares (LCP, CLS, FCP, TBT, Speed Index, transfer bytes, request
counts by type, JavaScript bytes, image bytes, and INP when an interaction is
supplied).

This is a **separate provider from the scenario browser**. Scenarios run in
Playwright contexts (Browser Run in the Cloudflare deployment, local Chromium
in the CLI); Lighthouse cannot run inside a Worker and needs to own its Chrome,
so it runs here, in Node, with a fresh headless Chrome per run. Every
measurement carries the name of the provider that produced it, the Lighthouse
version and a settings key, and reports show them.

## Providers

| Export | File | Use |
| --- | --- | --- |
| `lighthousePerformanceProvider({ chromePath?, name?, chromeFlags? })` | `src/lighthouse.ts` | In-process, used by the CLI and by the service below. Launches the Chromium installed for Playwright unless `chromePath` is given. |
| `remotePerformanceProvider({ baseUrl, token, fetch, name? })` | `src/client.ts` | Calls the HTTP service. Uses only `fetch`, so it runs in a Worker. |
| `cdpPerformanceProvider({ wsEndpoint, headers?, name? })` | `src/cdp.ts` | Lighthouse attached to an existing remote browser. Gated, see below. |

## Settings

Fixed per form factor and identical for production and preview:

| Form factor | Screen | CPU | Network (simulated) |
| --- | --- | --- | --- |
| `desktop` | 1350 x 940, scale 1 | no slowdown | 40 ms RTT, 10 Mbit/s |
| `mobile` | 412 x 823, scale 1.75 | 4x slowdown | 150 ms RTT, 1.6 Mbit/s |

These are Lighthouse's own desktop and mobile presets, with only the
performance category enabled. `settingsKey` is a hash of the resolved
settings, the measurement mode and the Lighthouse version. The comparison
refuses to compare two measurements whose keys differ.

## What a measurement means

- Each run starts a new Chrome with an empty profile. Runs are sequential.
- A run that fails (unreachable URL, timeout, Chrome crash) is returned as
  `{ ok: false, error }` with every metric `null`. It is not retried and not
  left out.
- A metric Lighthouse did not produce is `null`. Nothing is estimated.
- **INP** is `null` for a plain navigation. When `interaction` steps are given,
  the run is a Lighthouse user flow: a navigation (all other metrics), then a
  timespan in which the steps are performed, and INP is read from that
  timespan. Lighthouse does not apply simulated throttling inside a timespan,
  so INP is measured unthrottled in both environments. If the steps cannot be
  performed, or no interaction was recorded, INP stays `null` and the run's
  `error` field says why (`inp_not_measured: ...`) while its navigation metrics
  are kept.

## HTTP service

```sh
RUNNER_TOKEN=<at least 16 characters> \
ALLOWED_ORIGINS=https://app.example.com,https://preview.example.com \
node_modules/.bin/tsx --tsconfig tsconfig.json apps/perf-runner/src/server.ts
```

| Variable | Meaning |
| --- | --- |
| `RUNNER_TOKEN` | Required. Callers send `Authorization: Bearer <token>`. |
| `ALLOWED_ORIGINS` | Required. Comma-separated exact origins. A URL with any other origin is refused with `403 origin_not_allowed`, so the service cannot be pointed at other hosts on its network. |
| `PORT` | Default `8080`. |
| `CHROME_PATH` | Chrome to launch. Default: Playwright's Chromium. |
| `CHROME_FLAGS` | Extra Chrome flags, space-separated. The image sets `--no-sandbox`. |
| `RUNNER_NAME` | Provider name written into measurements. Default `lighthouse-container`. |

| Endpoint | Behaviour |
| --- | --- |
| `GET /healthz` | `200 { ok: true, provider }`. No token needed. |
| `POST /measure` | Body `{ url, formFactor: "desktop" \| "mobile", runs: 1..15, interaction? }`. Returns the measurement. `401` without a valid token, `403` for an origin outside the allowlist, `422` for a malformed body. |

Requests are measured one at a time; a second request waits for the first.

## Container

```sh
docker build --platform linux/amd64 -f apps/perf-runner/Dockerfile -t yomorai-perf-runner .
docker run --rm -p 8080:8080 --shm-size=1g \
  -e RUNNER_TOKEN=... -e ALLOWED_ORIGINS=https://app.example.com yomorai-perf-runner
```

The image is Node 26 with Chromium and its system libraries, and runs as an
unprivileged user.

**Memory and CPU.** Lighthouse asks for at least 2 dedicated cores and 2 GB of
memory, and recommends 4 to 8 GB. On Cloudflare Containers the smallest
predefined instance type that meets this is `standard-3` (2 vCPU, 8 GiB); the
smaller types have less than two cores and give unstable numbers. Run one
audit per instance at a time. Chrome is started with `--disable-dev-shm-usage`
because a container's default 64 MB `/dev/shm` crashes it mid-audit. The
container needs outbound Internet access to reach the deployments it measures.

## Remote browser over CDP (gated)

`cdpPerformanceProvider` connects Lighthouse to a browser that is already
running elsewhere. Whether that works against Cloudflare Browser Run is not
documented and has not been verified, so `CDP_PROVIDER_ENABLED` is `false` and
hosts must not offer the provider.

`conformance(reference, candidate, url, { formFactor?, runs?, tolerances? })`
measures the same URL with both providers, runs interleaved, and reports per
metric whether the medians agree within `CONFORMANCE_TOLERANCES` (timings 15 to
25 percent or 100 to 300 ms, CLS 0.02, bytes 2 percent, request count 1). Run
it against a real Browser Run endpoint with `lighthousePerformanceProvider()`
as the reference during deployment; enable the provider only if it returns
`ok: true`.
