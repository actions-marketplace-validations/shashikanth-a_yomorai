# Spec Delta

## ADDED Requirements

### Requirement: Deterministic confidence for deterministic outcomes
ID CLASS-012 (critical). The confidence of a `confirmed_regression`, and of an `environmental_difference` with a recorded deterministic cause, SHALL be assigned by the gate (0.9) and SHALL NOT be taken from a model's stated confidence, whether the model agrees or not. For these outcomes the CLASS-005 lowering of `critical` or `high` severity SHALL use only deterministic evidence completeness, never confidence.

#### Scenario: Agreeing model with low confidence
- **WHEN** a model agrees that a deterministic failure with severity hint `high` and complete evidence is a `confirmed_regression`, but states confidence 0.1
- **THEN** the finding keeps severity `high` and confidence 0.9, and with `failOn: high` the check concludes `failure`

#### Scenario: Incomplete evidence still lowers
- **WHEN** a deterministic failure rated `high` has evidence completeness below `minCompletenessForHigh`
- **THEN** its severity is lowered to `medium` with reason `severity_lowered:evidence_completeness`

#### Scenario: Model-judged outcomes unchanged
- **WHEN** a model proposes `unintended_change` at `high` with confidence 0.4 for a difference that is not a deterministic failure
- **THEN** CLASS-005 lowers it to `medium` with reason `severity_lowered:confidence`, as before

### Requirement: Scoped and grounded intent references
ID CLASS-013 (critical). The gate SHALL accept an intent reference only when the cited item names at least one route or category (otherwise `intent_ref_unscoped`), its quote is found in the pull request text (INTENT-007), and it is not a model-inferred item of a pull request flagged for instruction-like content. A deterministic failure SHALL become `intended_change` only through an item naming both its category and its route. Without the pull request text no reference SHALL be accepted.

#### Scenario: Broad item cited for a runtime error
- **WHEN** a model cites an item with no routes and no categories to call a new uncaught runtime error on `/products` intended
- **THEN** the finding is `confirmed_regression` at its deterministic severity, the rules include `intent_ref_unscoped`, and the check fails

#### Scenario: Item naming only the route
- **WHEN** a deterministic accessibility failure on `/checkout` is excused by an item naming `/checkout` but no category
- **THEN** the reference is rejected with `intent_ref_not_explicit_for_failure`

#### Scenario: Injected justification
- **WHEN** the pull request description contains instruction-like text and a model-inferred item quoting it names the failing route and category
- **THEN** the reference is rejected with `intent_ref_model_item_with_suspicious_content` and the failure stands

#### Scenario: Explicit, quoted item
- **WHEN** the description states verbatim that the products page throws during a migration and the cited item names `runtime` and `/products` with that quote
- **THEN** the runtime failure on `/products` is `intended_change` with that intent reference

### Requirement: Repository memory is created by maintainers
ID CLASS-014 (critical). Per-repository learned noise masks and accepted-difference baselines SHALL be created, renewed or removed only by an explicit maintainer action, SHALL be audited (AUDIT-001), SHALL expire (default 30 days, at most 180) and SHALL apply only to the route, viewport and finding fingerprint they name. Matches SHALL be reported as `environmental_difference` (cause `masked_dynamic`, with the entry id), never hidden. Nothing SHALL be learned automatically.

#### Scenario: Proposed mask awaits a maintainer
- **WHEN** the same carousel region showed `self_variance` in 5 of the last 6 reviews on `/` at `desktop-1440`
- **THEN** it is offered as a proposed mask and applies to no review until a maintainer accepts it

#### Scenario: Expired baseline
- **WHEN** an accepted-difference baseline is 31 days old with the default expiry
- **THEN** it no longer applies and the next matching observation is classified by the other rules

#### Scenario: Runtime error never remembered
- **WHEN** a maintainer tries to accept an introduced page error as a baseline
- **THEN** the action is refused with reason `deterministic_failure_not_acceptable`

#### Scenario: Match is visible
- **WHEN** an observation matches an accepted baseline created by maintainer `ana`
- **THEN** the finding is `environmental_difference` with cause `masked_dynamic` and shows the entry id, `ana` and the expiry date
