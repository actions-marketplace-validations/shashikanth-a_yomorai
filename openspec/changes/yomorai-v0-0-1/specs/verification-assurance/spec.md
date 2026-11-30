# Spec Delta

## Purpose

Establishes, with evidence, that the implementation conforms to these specifications: a traceability registry, formal models of critical protocols, conformance and mutation testing, and an honest release verification report.

## ADDED Requirements

### Requirement: Requirements registry
ID VERIFY-001 (critical). A machine-readable registry SHALL list every requirement ID in the OpenSpec specs with statement, criticality, acceptance condition, verification methods, verification artifacts (file paths and test IDs) and status; CI SHALL fail if a spec requirement ID is missing from the registry or a registry ID is missing from the specs.

#### Scenario: Unregistered requirement
- **WHEN** a new requirement ID is added to a spec without a registry entry
- **THEN** the traceability check fails and names the ID

### Requirement: Status derived from evidence
ID VERIFY-002 (critical). Requirement status SHALL be computed from CI results, not set by hand: `verified` only if every listed verification artifact exists and passed in the current CI run; otherwise `partially_verified`, `unverified` or `failing`. Existence of implementation code SHALL NOT affect status.

#### Scenario: Referenced test skipped
- **WHEN** a critical requirement's only acceptance test is marked skipped
- **THEN** its status is `unverified` in the report

### Requirement: Formal models checked by TLC
ID VERIFY-003 (critical). TLA+ models SHALL exist for approval and commit consistency, concurrent execution with retries, cancellation and idempotency, budget reservation and accounting, browser-session and credential isolation, and evidence integrity and classification; each SHALL document its assumptions, state variables, invariants, temporal properties, state-space bounds, counterexamples found and abstraction limitations, and SHALL pass TLC in CI.

#### Scenario: Invariant violated
- **WHEN** a model change allows publication of a stale SHA
- **THEN** TLC reports a counterexample and the CI gate fails

### Requirement: Model-to-implementation conformance
ID VERIFY-004 (critical). For each critical model invariant, stateful property-based tests SHALL drive the implementation with generated event sequences (including duplicates, reordering, retries, failures and cancellation), check the same invariant against implementation state after every step, and compare implementation transitions with a TypeScript transcription of the model's next-state relation.

#### Scenario: Generated sequence violates invariant
- **WHEN** a generated sequence makes the implementation publish a result for a superseded SHA
- **THEN** the property test fails and reports the shrunk sequence

### Requirement: Critical mutations detected
ID VERIFY-005 (critical). Mutation testing SHALL run on critical modules, and a catalogue of named critical mutations (at minimum: removed approval check, unapproved SHA allowed, stale publish allowed, budget reservation skipped, browser session reused across PRs, runtime errors suppressed, missing performance evidence treated as improvement, inconclusive promoted to confirmed) SHALL each be killed by the suite; any surviving critical mutation SHALL fail the release gate.

#### Scenario: Surviving mutation
- **WHEN** the "budget reservation skipped" mutation is applied and all tests still pass
- **THEN** the mutation gate fails and the report lists it as surviving

### Requirement: Release verification report
ID VERIFY-006. Each release build SHALL generate a report listing requirements implemented, with acceptance tests, model-checked, integration-tested and mutation-tested; requirements with insufficient evidence; known limitations; and outstanding critical risks — distinguishing model correctness, implementation conformance evidence, integration evidence and runtime assurance, and stating that tests are not proofs.

#### Scenario: Report generated
- **WHEN** the release workflow runs
- **THEN** a Markdown and JSON report is attached to the release with per-requirement status and evidence links

### Requirement: Release gates
ID VERIFY-007 (critical). A release SHALL be blocked unless type checks, lint, build validation, unit, schema and contract, property, TLC, integration, browser end-to-end, security, mutation and requirements-traceability gates pass and every critical requirement is `verified`.

#### Scenario: Critical requirement unverified
- **WHEN** one critical requirement is `partially_verified`
- **THEN** the release job fails naming that requirement

### Requirement: Specification precedes implementation
ID VERIFY-008. Before product implementation begins, the proposal, requirements, architecture and data model, threat model, formal verification plan, initial TLA+ models passing TLC, requirements registry, and milestones with acceptance criteria SHALL exist in the repository and be recorded as an approved pre-implementation gate.

#### Scenario: Gate check
- **WHEN** the pre-implementation gate is evaluated
- **THEN** each listed artifact exists at its documented path, the initial models pass TLC, and the user's approval is recorded
