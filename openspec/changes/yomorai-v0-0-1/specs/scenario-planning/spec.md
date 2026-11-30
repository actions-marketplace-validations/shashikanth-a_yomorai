# Spec Delta

## Purpose

Derives the browser scenarios a review runs — identical for production and preview — from intent, routes and discovered controls, under hard safety constraints for production.

## ADDED Requirements

### Requirement: Scenario definition
ID SCEN-001. A scenario SHALL be a schema-validated, deterministic list of steps (navigate, wait-for-ready, scroll, click, type, select, press key, open/close modal, assert) with a stable scenario ID, route, viewport profile, auth profile and origin of the scenario (`configured`, `derived`, `model-proposed`).

#### Scenario: Model-proposed scenario validated
- **WHEN** a model proposes a scenario containing a step type not in the schema
- **THEN** the scenario is rejected and recorded as invalid, and is not executed

### Requirement: Environment equivalence
ID SCEN-002 (critical). The same scenario definition SHALL be executed against production and preview, differing only in origin. A scenario SHALL NOT be compared unless it ran in both environments with the same viewport, browser version and auth mode.

#### Scenario: Scenario fails only in production
- **WHEN** a scenario cannot run in production because its route does not exist there
- **THEN** it is recorded as `preview_only`, and its preview results are reported without a comparison claim

### Requirement: Read-only production guard
ID SCEN-003 (critical). During production execution, requests using methods other than GET, HEAD and OPTIONS to production origins SHALL be blocked unless the exact method and URL pattern are on the repository's safe-request allowlist; form submissions SHALL be blocked under the same rule. Every block SHALL be recorded.

#### Scenario: Checkout submit blocked
- **WHEN** a production scenario clicks a button that issues `POST /api/orders`
- **THEN** the request is aborted before leaving the browser, recorded as `blocked_by_production_guard`, and the scenario continues or ends as `incomplete`

### Requirement: Destructive-action denylist
ID SCEN-004 (critical). Scenario planning SHALL exclude steps targeting controls whose accessible name or configured selector matches the destructive-action denylist (e.g. delete, pay, purchase, send, unsubscribe, transfer) in production, regardless of scenario origin.

#### Scenario: Delete button in scenario
- **WHEN** a derived production scenario includes clicking a control named "Delete account"
- **THEN** that step is removed and the scenario is marked `reduced_for_safety`

### Requirement: Scenario selection and limits
ID SCEN-005. Scenarios SHALL be prioritised direct impact first, then configured critical paths, then speculative impact, and truncated to the configured per-review scenario limit; truncation SHALL be reported with the omitted scenarios listed.

#### Scenario: Limit reached
- **WHEN** 40 candidate scenarios exist and the limit is 25
- **THEN** 25 run, ordered by priority, and the report lists the 15 omitted

### Requirement: Functional outcome comparison
ID SCEN-006. For each step, execution SHALL record its outcome (succeeded, element not found, not actionable, timed out, blocked) and the resulting URL, dialog state and asserted content; differing outcomes between environments SHALL be reported as functional differences (broken navigation, nonfunctional control, unexpected redirect, broken modal, missing content, failed form validation).

#### Scenario: Control stops working
- **WHEN** clicking "Open filters" opens a dialog in production but produces no dialog in preview
- **THEN** a functional difference `broken_modal` is reported with both step outcomes as evidence

### Requirement: Scenario sources
ID SCEN-007. Scenarios SHALL be derived from configured critical paths, changed routes and components, the PR description, the application's discovered navigation links, and forms and interactive controls discovered on affected routes; each scenario SHALL record which sources produced it.

#### Scenario: Discovered form
- **WHEN** an affected route contains a search form that no configuration mentions
- **THEN** a derived scenario fills and submits it in preview, with source `discovered_form`

### Requirement: State-changing steps in production
ID SCEN-008 (critical). A scenario step that would send a guarded request in production SHALL be executed in production only up to, and not including, that step, unless the request is on the safe-request allowlist. Comparison SHALL cover the steps executed in both environments; the remaining steps SHALL be reported as `preview_only`, with failures there judged against the scenario's expected outcome and never against production.

#### Scenario: Contact form submission
- **WHEN** a scenario submits a contact form whose POST is not allowlisted
- **THEN** production runs through filling the form, preview also submits, the pre-submit states are compared, and the submission result is reported as `preview_only`

#### Scenario: Preview-only submission fails
- **WHEN** the preview-only submission returns HTTP 500
- **THEN** a functional finding `form_submission_failure` is reported from preview evidence and labelled as having no production comparison

### Requirement: Test identities and seeded data
ID SCEN-009. Scenarios that depend on account or data state SHALL declare the seeded-data preconditions they require; environments SHALL declare which test identities and seed sets they provide. A scenario whose preconditions are not provided by an environment SHALL NOT run there and SHALL be reported as `precondition_unavailable`. Yomorai SHALL NOT create, modify or delete data in production to satisfy a precondition.

#### Scenario: Seed missing in production
- **WHEN** a scenario requires seed set `demo-orders` which production does not declare
- **THEN** it runs in preview only and is reported as `precondition_unavailable` for production
