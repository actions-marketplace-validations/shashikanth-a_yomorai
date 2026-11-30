# Spec Delta

## Purpose

Converts behaviour that Yomorai actually observed and verified into candidate Playwright tests that maintainers can review, approve and export, without ever changing protected branches automatically.

## ADDED Requirements

### Requirement: Candidates from verified behaviour only
ID TESTGEN-001 (critical). Test candidates SHALL be generated only from scenarios that executed successfully in preview and whose expected outcomes are backed by stored evidence; no candidate SHALL assert behaviour that was not observed.

#### Scenario: Failed scenario
- **WHEN** a scenario failed in preview
- **THEN** no test candidate is generated from it

### Requirement: Candidate contents
ID TESTGEN-002. Each candidate SHALL include test name, route, preconditions (viewport, auth profile, data), interaction steps, expected outcome, evidence references, preserved-behaviour description and generated Playwright TypeScript code.

#### Scenario: Candidate view
- **WHEN** a user opens a candidate
- **THEN** all listed fields are present and the code references stable locators (role, label, test ID) before CSS selectors

### Requirement: Generated code is valid
ID TESTGEN-003. Generated code SHALL type-check against the Playwright test API and SHALL be executed once against the preview before being offered; candidates that fail to compile or pass SHALL be marked `invalid` with the error.

#### Scenario: Candidate self-check
- **WHEN** a candidate is generated
- **THEN** it is run against preview and shown with its pass/fail result

### Requirement: Approval lifecycle
ID TESTGEN-004 (critical). Candidates SHALL have states `proposed`, `approved`, `rejected`, `exported`; only a maintainer SHALL approve; export SHALL produce a file download, a patch, or a pull request to a non-protected branch, and SHALL NEVER push to a protected branch.

#### Scenario: Export as PR
- **WHEN** a maintainer exports approved candidates as a pull request
- **THEN** Yomorai creates a new branch and opens a PR against the default branch without merging it
