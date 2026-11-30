# Spec Delta

## Purpose

Tracks what each review costs the customer and enforces budgets by reserving spend before it happens, reconciling it afterwards, and stopping work when limits are reached.

## ADDED Requirements

### Requirement: Usage metering
ID BUDGET-001. Yomorai SHALL record per review: browser session seconds by provider, performance-runner seconds, model input/output tokens by model, evidence bytes stored, and derived cost estimates using a configurable, dated price table.

#### Scenario: Cost displayed
- **WHEN** a review completes
- **THEN** its usage record lists each meter with quantity, unit price, price-table date and estimated cost

### Requirement: Reserve before spend
ID BUDGET-002 (critical). Before any metered operation (browser session, Lighthouse run, model call), Yomorai SHALL atomically reserve its estimated maximum cost against the applicable budgets; if the reservation would exceed any budget the operation SHALL NOT start.

#### Scenario: Reservation denied
- **WHEN** a model call's reservation would exceed the repository's remaining monthly budget
- **THEN** the call does not happen and the review becomes `budget_exhausted` with partial results reported as partial

### Requirement: Reconciliation
ID BUDGET-003 (critical). After each metered operation, the reservation SHALL be replaced by actual usage; unused reservation SHALL be released; failed or cancelled operations SHALL release their reservation minus any usage actually incurred. Committed plus reserved spend SHALL never exceed the budget.

#### Scenario: Call cheaper than reserved
- **WHEN** a call reserved $0.05 and actually cost $0.02
- **THEN** $0.02 is committed and $0.03 released

### Requirement: Budget scopes and limits
ID BUDGET-004. Budgets SHALL be configurable per review, per repository per calendar month and per installation per month, along with limits on scenarios, viewports, performance runs and review duration.

#### Scenario: Review duration limit
- **WHEN** a review exceeds its configured maximum duration
- **THEN** it is cancelled with reason `duration_limit` and partial results are labelled partial

### Requirement: Concurrency-safe accounting
ID BUDGET-005 (critical). Concurrent reviews SHALL NOT be able to jointly exceed a shared budget; reservations SHALL be serialized per budget scope.

#### Scenario: Two reviews race
- **WHEN** two reviews each request a reservation that alone fits but together exceed the remaining budget
- **THEN** exactly one reservation succeeds
