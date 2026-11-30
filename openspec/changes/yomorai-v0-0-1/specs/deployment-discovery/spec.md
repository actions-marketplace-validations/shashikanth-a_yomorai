# Spec Delta

## Purpose

Finds the preview deployment built from the PR head SHA and the production deployment it should be compared with, verifies both are ready and consistent, and never fabricates URLs.

## ADDED Requirements

### Requirement: Supported discovery sources
ID DEPLOY-001. Yomorai SHALL discover deployments from GitHub Deployments and deployment statuses, deployment bot comments matching configured patterns, Cloudflare Pages preview deployments, Cloudflare Workers preview versions, and explicitly configured URLs, through a provider adapter interface.

#### Scenario: GitHub deployment status
- **WHEN** a `deployment_status` event with state `success` arrives for the PR head SHA with an environment URL
- **THEN** that URL is recorded as the preview candidate with source `github-deployment` and its deployment ID

### Requirement: Preview bound to head SHA
ID DEPLOY-002 (critical). A preview deployment SHALL be accepted only if the provider reports it was built from the review's exact head SHA. A deployment for any other SHA SHALL be rejected as stale.

#### Scenario: Stale preview
- **WHEN** the only available preview deployment was built from the previous head SHA
- **THEN** discovery keeps waiting and, on timeout, fails with `preview_not_found_for_sha`

### Requirement: No invented URLs
ID DEPLOY-003 (critical). Yomorai SHALL NOT construct, guess or have a model produce deployment URLs. Every URL used SHALL come from a provider response or explicit configuration and SHALL be recorded with its source.

#### Scenario: No deployment found
- **WHEN** no provider returns a preview for the head SHA and none is configured
- **THEN** the review fails with `preview_not_found_for_sha` and no browser execution occurs

### Requirement: Production baseline identification
ID DEPLOY-004. Production SHALL be resolved from configuration or a provider. Yomorai SHALL record the production deployment's commit SHA when the provider reports it, and SHALL record `unknown` otherwise; reports SHALL state whether production corresponds to the PR base SHA.

#### Scenario: Production behind base
- **WHEN** the production deployment SHA differs from the PR base SHA
- **THEN** the report warns that differences may include unrelated commits, and affected findings are capped at `inconclusive` unless the diff explains them

### Requirement: Readiness verification
ID DEPLOY-005. Before execution, each environment SHALL pass a readiness check: HTTP success on configured readiness paths within a timeout and, when configured, a page-exposed build identifier that matches the expected SHA.

#### Scenario: Build identifier mismatch
- **WHEN** the preview serves a build identifier that differs from the head SHA
- **THEN** discovery fails with `deployment_identity_mismatch`

### Requirement: Origin allowlist
ID DEPLOY-006 (critical). Discovered URLs SHALL be accepted only if their origin matches the repository's configured allowlist for that environment.

#### Scenario: Deployment comment points elsewhere
- **WHEN** a PR comment advertises a preview URL on an origin not in the allowlist
- **THEN** the URL is ignored and the rejection is audited
