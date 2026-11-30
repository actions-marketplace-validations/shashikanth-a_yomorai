# Spec Delta

## ADDED Requirements

### Requirement: Durable step granularity
ID LIFE-013. On the Cloudflare deployment each engine stage SHALL run as its own named Workflow step, and browser stages SHALL be split into steps per scenario batch that run in parallel. Step names SHALL be deterministic. Waiting for deployments or for human-assisted authentication SHALL use the platform's durable sleep and event waiting, never waiting inside a step. Every step's timeout SHALL be 30 minutes or less. After a restart only unfinished steps SHALL run again (LIFE-008).

#### Scenario: Eviction during production execution
- **WHEN** the Workflow is evicted after 7 of 10 production batches completed
- **THEN** on resume only the 3 unfinished batches run again

#### Scenario: Deployment not ready
- **WHEN** the preview deployment is not yet ready
- **THEN** the Workflow sleeps durably between checks and holds no step open while waiting

### Requirement: Permanent errors and deterministic operation keys
ID LIFE-014. Permanent failures (invalid configuration, missing authorization, stale review) SHALL end the review without retries, and model and browser operations SHALL be keyed by stable identifiers (review, stage, scenario, environment, pass, batch), never by an in-memory counter, so that a retried step reserves and records each operation under the same key.

#### Scenario: Invalid configuration
- **WHEN** a review fails because the repository configuration is invalid
- **THEN** the Workflow ends after one attempt with `invalid_config` and is not retried

#### Scenario: Retried batch
- **WHEN** a classification batch step is retried after a crash
- **THEN** its budget reservation and model I/O record use the same operation key as the first attempt
