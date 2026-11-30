# Spec Delta

## Purpose

Lets a customer install and operate Yomorai entirely in their own Cloudflare and GitHub accounts, with a portable core that also runs outside Cloudflare.

## ADDED Requirements

### Requirement: No central service
ID DEPLOYOPS-001 (critical). Normal operation SHALL require no Yomorai-operated service, account or telemetry endpoint; any optional telemetry SHALL be off by default and sent only to customer-configured destinations.

#### Scenario: Network egress review
- **WHEN** a full review runs on a customer deployment
- **THEN** outbound requests go only to GitHub, the customer's Cloudflare resources, configured model providers and the reviewed origins

### Requirement: Guided installation
ID DEPLOYOPS-002. `yomorai init` and documented steps SHALL create the GitHub App from a manifest, provision D1, R2, Workflows, Durable Objects, Browser Run and Workers AI bindings, apply migrations, set secrets and deploy the Worker, ending with a passing `yomorai doctor`.

#### Scenario: Fresh install
- **WHEN** a user follows the quick start in an empty Cloudflare account
- **THEN** a PR in their test repository receives a Yomorai check after approval

### Requirement: Portable core
ID DEPLOYOPS-003. The core engine and analysis packages SHALL NOT import Cloudflare-specific modules; Cloudflare services SHALL be used only through adapter packages, enforced by an automated dependency rule.

#### Scenario: Forbidden import
- **WHEN** a core package imports `cloudflare:workers`
- **THEN** the dependency-boundary check fails CI

### Requirement: GitHub Action entry point
ID DEPLOYOPS-004. A GitHub Action SHALL forward review requests to the customer's deployment or run a local-mode review on the runner, and SHALL NOT check out or execute PR code in a context holding secrets.

#### Scenario: Fork PR workflow
- **WHEN** the action runs for a fork PR
- **THEN** it uses no repository secrets with PR-controlled code and defers to the approval flow

### Requirement: Upgrades and migrations
ID DEPLOYOPS-005. Database schema changes SHALL ship as ordered, forward-only migrations applied by the deploy command, and the Worker SHALL refuse to serve when the schema version is behind.

#### Scenario: Unapplied migration
- **WHEN** the Worker starts with a database one migration behind
- **THEN** it returns 503 with `schema_out_of_date` on API routes and processes no webhooks
