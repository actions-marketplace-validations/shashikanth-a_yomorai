# Spec Delta

## ADDED Requirements

### Requirement: Bounded execution pool
ID BROWSER-009. Browser executions of one review SHALL run in a bounded pool (configurable; default 4 locally, 2 on hosted CI runners), production and preview concurrently, while a scenario's production runs SHALL start only after its own preview run (SCEN-008) and derived scenarios only after their source visit (SCEN-007). Each execution SHALL still use a fresh isolated context (BROWSER-006), and duration and budget limits SHALL count every in-flight execution.

#### Scenario: Pool of four
- **WHEN** a review has 12 scenarios and the pool size is 4
- **THEN** at most 4 executions are in flight at any time, and each runs in its own context that is closed when it ends

#### Scenario: Production waits for its preview
- **WHEN** the preview run of scenario A has not finished
- **THEN** no production run of scenario A has started, while preview runs of other scenarios proceed

#### Scenario: Duration limit with executions in flight
- **WHEN** the review reaches its duration limit while 3 executions are running
- **THEN** those executions are stopped, their contexts destroyed, and the review is reported as partial

### Requirement: Event-driven readiness
ID BROWSER-010. Readiness after navigation and after each step SHALL be detected from observable signals (a configured application signal or selector, otherwise network idle from request events) rather than fixed polling windows, SHALL NOT be awaited twice for one navigation, and SHALL fall back to a bounded quiet window (default 150 ms, maximum wait unchanged) only when no signal is observable. The signal used SHALL be recorded in the execution metadata.

#### Scenario: Application signals readiness
- **WHEN** the configured readiness signal becomes true 80 ms after load
- **THEN** the checkpoint is captured without waiting for a quiet window, and the metadata records `readiness: app_signal`

#### Scenario: Chatty page
- **WHEN** a page never becomes network-idle
- **THEN** capture proceeds after the configured maximum wait and the metadata records `readiness: timeout`

### Requirement: Browser session resilience
ID BROWSER-011. A failed, closed or disconnected browser SHALL NOT be reused or cached; the next execution SHALL reconnect or launch anew. Launch-rate and concurrency rejections (HTTP 429, honouring `Retry-After`) and transient launch failures SHALL be retried with bounded jittered backoff and reported as retryable. Warm sessions MAY be kept and reconnected, but every execution SHALL create and destroy its own context (BROWSER-006).

#### Scenario: Browser released mid-review
- **WHEN** the remote browser session closes between two executions
- **THEN** the next execution reconnects or launches a new browser instead of failing every later execution

#### Scenario: Launch rate exceeded
- **WHEN** the browser service answers a launch with 429 and `Retry-After: 2`
- **THEN** the launch is retried no sooner than 2 seconds later, at most the configured number of times, and then fails as `browser_unavailable` with `retryable: true`

### Requirement: Per-repository browser limit
ID BROWSER-012. On the Cloudflare deployment, concurrent remote browsers SHALL be limited per repository by the repository's own coordinating object (no global singleton), with a configurable limit that never exceeds the account's documented concurrency; executions SHALL fan out across several browsers up to that limit, each browser holding several contexts. A review that cannot obtain a browser SHALL wait in order, not fail, until its duration limit.

#### Scenario: Two reviews of one repository
- **WHEN** the repository limit is 3 browsers and two reviews each want 2
- **THEN** at most 3 browsers are open for that repository and the remaining executions wait for a slot

### Requirement: Lighter second production pass
ID BROWSER-013. The second production pass used for self-variance (CLASS-010) SHALL capture only what self-variance detection compares (screenshot and DOM snapshot per checkpoint) and SHALL NOT repeat accessibility, focus-order or resource-timing collection; the accessibility engine SHALL be injected once per page rather than per checkpoint.

#### Scenario: Pass two evidence
- **WHEN** production pass 2 of a scenario completes
- **THEN** its evidence contains screenshots and DOM snapshots and no accessibility or timing evidence, and self-variance is still computed
