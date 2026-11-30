# Spec Delta

## Purpose

A command-line interface that runs and inspects reviews locally or against a customer's deployment, using the same review engine as the GitHub integration.

## ADDED Requirements

### Requirement: Command set
ID CLI-001. The CLI SHALL provide `init`, `connect`, `doctor`, `review`, `status`, `findings`, `evidence export`, `tests generate`, `approve` and `audit verify`, each with `--help` and machine-readable `--json` output.

#### Scenario: JSON output
- **WHEN** a user runs `yomorai findings <review-id> --json`
- **THEN** the output validates against the published findings schema

### Requirement: Local review
ID CLI-002. `yomorai review --production <url> --preview <url>` SHALL run a complete review locally (local browser and storage, configured model providers), optionally limited by `--categories`, `--routes` and `--viewports`, and SHALL accept `--pr <number>` to load intent from GitHub.

#### Scenario: Visual-only local run
- **WHEN** a user runs a local review with `--categories visual`
- **THEN** only visual analysis runs and other categories are reported as `not_requested`

### Requirement: Remote mode
ID CLI-003. With `--remote`, review commands SHALL submit to and read from the configured customer deployment's API using a scoped API token.

#### Scenario: Remote status
- **WHEN** a user runs `yomorai status <review-id> --remote`
- **THEN** the status shown matches the dashboard for that review

### Requirement: Exit codes
ID CLI-004. `review` SHALL exit 0 when the review completes with no findings at or above the failing threshold, 1 when such findings exist, 2 for configuration or authorization errors and 3 for incomplete reviews.

#### Scenario: Incomplete review
- **WHEN** preview discovery fails during `yomorai review`
- **THEN** the CLI exits with code 3 and prints the failing stage

### Requirement: Same engine
ID CLI-005. The CLI SHALL invoke the same core engine package as the Cloudflare orchestrator; given identical evidence fixtures, both SHALL produce identical findings.

#### Scenario: Parity test
- **WHEN** the parity fixture is reviewed via CLI and via the orchestrator test harness
- **THEN** finding sets are equal after removing timestamps and execution IDs
