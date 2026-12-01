# Spec Delta

## Purpose

Runs scenarios in real browsers with consistent configuration, captures complete evidence with provenance metadata, and keeps every execution isolated from every other.

## ADDED Requirements

### Requirement: Browser providers
ID BROWSER-001. Execution SHALL support a remote provider (Cloudflare Browser Run) as primary and a local Chromium provider for CLI and CI use, behind one provider interface. Reports SHALL record which provider and browser version produced each piece of evidence.

#### Scenario: CLI without Cloudflare
- **WHEN** the CLI runs a review with no Cloudflare credentials
- **THEN** the local Chromium provider is used and recorded in evidence metadata

### Requirement: Viewport profiles
ID BROWSER-002. Yomorai SHALL ship documented viewport profiles `desktop-1440` (1440x900, DPR 1), `laptop-1280` (1280x800, DPR 1) and `mobile-390` (390x844, DPR 2, touch, mobile UA), and SHALL allow custom profiles in configuration, including a profile that replaces a built-in one (for example to capture `mobile-390` at another device pixel ratio). (DPR of `mobile-390` changed from 3 to 2 by `review-speed-and-hardening`, BROWSER-014.)

#### Scenario: Mobile profile applied
- **WHEN** a scenario uses `mobile-390`
- **THEN** both environments run with that viewport, DPR, touch emulation and user agent

### Requirement: Readiness and determinism controls
ID BROWSER-003. Before capture, execution SHALL wait for configured readiness signals (network idle window, selector, or app-exposed ready flag) and SHALL apply determinism controls: reduced motion, disabled CSS animations and transitions, fixed timezone, locale and clock where configured.

#### Scenario: Animated hero
- **WHEN** a page contains a CSS animation
- **THEN** screenshots are captured with animations disabled in both environments

### Requirement: Evidence capture
ID BROWSER-004. For each scenario checkpoint the executor SHALL capture a full-page screenshot, serialized DOM snapshot, accessibility tree, console messages, page errors, failed and blocked network requests, and resource timing entries.

#### Scenario: Checkpoint capture
- **WHEN** a scenario reaches a checkpoint
- **THEN** all listed evidence kinds are stored, or each missing kind is recorded with a reason

### Requirement: Evidence metadata
ID BROWSER-005 (critical). Every evidence item SHALL record repository, PR number, commit SHA, deployment ID, environment, route, viewport, browser provider and version, timestamp, scenario ID, execution ID and a content hash.

#### Scenario: Metadata completeness check
- **WHEN** an evidence item is persisted without a deployment ID
- **THEN** persistence fails validation and the item is not used for comparison

### Requirement: Session isolation
ID BROWSER-006 (critical). Each execution (one review, one environment, one auth profile) SHALL use a fresh browser context with no cookies, storage, cache or service workers from any other execution; contexts SHALL be destroyed when the execution ends, fails or is cancelled.

#### Scenario: Two PRs concurrently
- **WHEN** reviews for PR 10 and PR 11 run at the same time with the same auth profile
- **THEN** each uses its own context and no cookie or storage value created in one is observable in the other

### Requirement: Navigation confined to allowlist
ID BROWSER-007 (critical). Top-level navigation SHALL be confined to the environment's origin allowlist; navigations elsewhere SHALL be aborted and recorded. Sub-resource requests to other origins SHALL be permitted but SHALL never carry stored credentials.

#### Scenario: Redirect to external site
- **WHEN** a preview page redirects to an origin outside the allowlist
- **THEN** navigation is aborted and recorded as `blocked_navigation`

### Requirement: Browser content cannot reach privileged operations
ID BROWSER-008 (critical). The browser executor SHALL hold no GitHub credentials, no orchestration credentials and no secrets other than the authentication profile of its own execution. No function, binding or network endpoint reachable from page scripts SHALL be able to read credentials, change review state, approve, publish, or alter budgets or configuration.

#### Scenario: Page calls the control plane
- **WHEN** a script in a reviewed page sends requests to the Yomorai API or webhook endpoint
- **THEN** the requests carry no Yomorai credentials and cause no state change

#### Scenario: Exposed bindings
- **WHEN** the set of functions exposed by Yomorai into the page context is enumerated
- **THEN** none returns credentials or triggers orchestration actions
