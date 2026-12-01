# Spec Delta

## ADDED Requirements

### Requirement: Streaming comparison within CPU limits
ID VISUAL-006. Each scenario SHALL be compared as soon as both environments' evidence for it exists. Each image SHALL be decoded at most once per comparison and a difference mask encoded only when stored. On Cloudflare, pixel comparison SHALL run where it fits the per-step Worker CPU limit (in the browser or as WebAssembly, in steps bounded per scenario batch) and SHALL give the same results as the reference comparator on the golden fixtures.

#### Scenario: Early comparison
- **WHEN** scenario A's three executions have finished and scenario B's are still running
- **THEN** scenario A's comparison results are recorded before scenario B's executions finish

#### Scenario: Same verdicts everywhere
- **WHEN** the golden fixtures are compared with the in-browser or WebAssembly comparator
- **THEN** every observation equals the one produced by the reference comparator

### Requirement: Vision only where pixels add information
ID VISUAL-007. Only visual differences the DOM snapshots do not explain SHALL go to the vision model: one whose kind and every merged kind is a geometry change of a matched element (`layout_shift`, `size_change`, `spacing_change`, `document_size_change`) SHALL NOT. A difference seen identically by several scenarios SHALL be described once and attached to each. Each call SHALL describe one difference, within the role's bound (MODEL-007); a failed call leaves only its own difference undescribed.

#### Scenario: Footer moved
- **WHEN** the footer element moved 16px up and its size and spacing changed, and nothing else changed for it
- **THEN** no vision call is made for that difference

#### Scenario: Same overlay in two scenarios
- **WHEN** the visit and the navigation scenario of `/checkout` at `desktop-1440` both find the same overlay
- **THEN** one vision call describes it and both findings carry the description

#### Scenario: Overlay and pixel-only differences
- **WHEN** a review has an overlay and two pixel differences with no matched element
- **THEN** three vision calls are made, at most the role's bound at once, one difference each
