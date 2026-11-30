# Spec Delta

## Purpose

The authenticated web application where maintainers configure repositories, follow reviews, inspect evidence, manage test candidates and control usage — always showing real backend data.

## ADDED Requirements

### Requirement: Access control
ID DASH-001 (critical). Dashboard access SHALL require GitHub sign-in through the customer's GitHub App; users SHALL see only repositories where they currently have at least read permission, and configuration and approval actions SHALL require the configured maintainer permission.

#### Scenario: Read-only user
- **WHEN** a user with read permission opens repository settings
- **THEN** settings are visible but every mutating control is disabled and the API rejects mutations with 403

### Requirement: Repository configuration
ID DASH-002. The dashboard SHALL let maintainers connect installed repositories and edit review policy, trust policy, environments and origin allowlists, route discovery, authentication profiles (without revealing stored secrets), triggers, approval requirements, retention and budgets, validated against the same schema as the configuration file.

#### Scenario: Invalid allowlist
- **WHEN** a maintainer saves a production origin allowlist entry that is not a valid HTTPS origin
- **THEN** the save is rejected with a field-level error

### Requirement: Review list and detail
ID DASH-003. The dashboard SHALL list PRs with review status, head SHA, deployments and history, and SHALL show a review detail page with live stage progress, intent record, findings grouped by severity and category with classification, confidence and evidence completeness, evidence gaps, skipped scenarios and cost.

#### Scenario: Live progress
- **WHEN** a review is executing
- **THEN** the detail page updates stage status within 5 seconds of each transition without reload

### Requirement: Evidence viewer
ID DASH-004. For each finding the dashboard SHALL show production and preview screenshots with side-by-side, swipe and overlay-diff modes, DOM and accessibility-tree evidence, interaction steps, console and network observations, performance measurements, the relevant PR diff hunk or component, classification and confidence, the AI assessment labelled separately from observations, and evidence provenance including hashes.

#### Scenario: Swipe comparison
- **WHEN** a user drags the swipe handle on a visual finding
- **THEN** production and preview screenshots are revealed at the handle position with the diff region outlined

### Requirement: Test candidate management
ID DASH-005. Maintainers SHALL be able to view, approve, reject and export test candidates, seeing preserved behaviour, generated code and self-check result.

#### Scenario: Reject candidate
- **WHEN** a maintainer rejects a candidate
- **THEN** its state becomes `rejected` and the action is audited

### Requirement: Usage and budgets view
ID DASH-006. The dashboard SHALL show usage per review and per period by meter, current reservations, remaining budget, and budget configuration.

#### Scenario: Budget nearly exhausted
- **WHEN** committed plus reserved spend reaches 80% of a monthly budget
- **THEN** the usage view and repository header show a warning

### Requirement: Honest data display
ID DASH-007 (critical). The dashboard SHALL display only data returned by the backend; unavailable integrations SHALL be shown as unavailable with the reason, and empty states SHALL be empty — no sample or placeholder data presented as real.

#### Scenario: No reviews yet
- **WHEN** a newly connected repository has no reviews
- **THEN** the review list shows an empty state with setup guidance and no example rows

### Requirement: Accessible and responsive UI
ID DASH-008. The dashboard SHALL meet WCAG 2.2 AA for supported flows, be fully keyboard operable, and remain usable from 375px width upward.

#### Scenario: Automated audit
- **WHEN** axe-core runs against the review detail and evidence viewer pages
- **THEN** no serious or critical violations are reported

### Requirement: Approved dashboard design
ID DASH-009. The dashboard SHALL implement the approved dashboard design specification (`docs/design/dashboard.md`), which defines the design system, information hierarchy and the review-detail and evidence-viewer screens in detail.

#### Scenario: Design review
- **WHEN** the review detail and evidence viewer are compared with the design specification
- **THEN** each specified layout region, state and interaction is present
