# Spec Delta

## Purpose

Publishes review outcomes to GitHub as a check run and a single consolidated PR comment for the exact reviewed commit, from a trusted context separate from browser inspection.

## ADDED Requirements

### Requirement: Check run per reviewed SHA
ID GH-001. Yomorai SHALL create a check run named `Yomorai` on the reviewed head SHA, updating it through `queued`, `in_progress` and `completed`, with conclusion `success` (no confirmed regressions or unintended changes at or above the failing threshold), `failure`, `neutral` (inconclusive only or partial evidence), `cancelled` or `action_required` (awaiting approval).

#### Scenario: Confirmed regression
- **WHEN** a review completes with a high-severity confirmed regression and the failing threshold is high
- **THEN** the check concludes `failure` with a summary linking to the dashboard

### Requirement: Single consolidated comment
ID GH-002. Yomorai SHALL maintain one PR comment per PR, updated in place for each new review, summarizing intent, findings by severity and classification, evidence gaps, skipped scenarios, test candidates and cost, with links to evidence.

#### Scenario: Second review updates comment
- **WHEN** a new review completes for a newer SHA
- **THEN** the existing Yomorai comment is edited, not duplicated, and names the new SHA

### Requirement: Publication only from trusted context
ID GH-003 (critical). Only the orchestrator, using the GitHub App installation token, SHALL publish; browser executors and model adapters SHALL have no access to GitHub credentials, and published text derived from untrusted content SHALL be escaped to prevent markdown/HTML injection and unwanted mentions.

#### Scenario: Malicious page title
- **WHEN** a preview page title contains `@org/team <img src=x onerror=...>`
- **THEN** the published comment renders it as inert escaped text with no mention notification

### Requirement: Minimal permissions
ID GH-004. The default GitHub App manifest SHALL request only: checks write, pull requests write, issues write (comments), contents read, deployments read and metadata read. Contents write SHALL be requested only by the optional manifest variant that enables test export as pull requests.

#### Scenario: Manifest review
- **WHEN** the default App manifest is inspected
- **THEN** it requests no permissions beyond the listed set and no contents write
