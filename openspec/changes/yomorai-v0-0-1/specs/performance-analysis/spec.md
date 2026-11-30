# Spec Delta

## Purpose

Measures page performance in both environments with Lighthouse and compares the results honestly, accounting for noise and refusing to draw conclusions from missing or incomparable data.

## ADDED Requirements

### Requirement: Lighthouse measurement
ID PERF-001. For each configured performance route and viewport, Yomorai SHALL collect LCP, CLS, FCP, TBT, Speed Index, total transfer bytes, request counts by type, JavaScript bytes and image bytes using Lighthouse with identical throttling settings in both environments.

#### Scenario: Metrics captured
- **WHEN** performance analysis runs for `/pricing` at `desktop-1440`
- **THEN** each listed metric is recorded for both environments with the Lighthouse version and settings

### Requirement: INP reported only when measured
ID PERF-002. INP SHALL be reported only when collected from an interaction-driven measurement; otherwise it SHALL be reported as `not_measured` and never estimated.

#### Scenario: Navigation-only run
- **WHEN** only navigation-mode Lighthouse runs
- **THEN** INP is shown as `not_measured`

### Requirement: Repeated measurement and uncertainty
ID PERF-003. Each environment SHALL be measured a configurable number of runs (default 5) interleaved between environments; comparisons SHALL use medians and SHALL report a change only when it exceeds both the configured absolute threshold and the observed run-to-run spread.

#### Scenario: Noisy LCP
- **WHEN** preview's median LCP is 80ms slower but run spread is 300ms
- **THEN** the LCP comparison is `within_noise` and no regression is reported

### Requirement: Incomparable data never yields a verdict
ID PERF-004 (critical). If a metric is missing, failed or measured under different settings in either environment, the comparison SHALL be `incomparable` and SHALL NOT be reported as improvement or regression.

#### Scenario: Missing preview metric
- **WHEN** Lighthouse fails for preview and succeeds for production
- **THEN** every metric for that route is `incomparable` and no improvement or regression finding is produced

### Requirement: Separate performance runner
ID PERF-005. Lighthouse SHALL run on a Node-based performance provider (local Chromium, or a remote browser over CDP where verified to work) independent of the scenario browser provider, and reports SHALL name the provider used.

#### Scenario: Remote performance unavailable
- **WHEN** the configured remote CDP performance provider is unreachable
- **THEN** performance analysis is marked `failed` with the provider error and other analyses continue
