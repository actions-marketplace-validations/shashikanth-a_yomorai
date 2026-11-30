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
