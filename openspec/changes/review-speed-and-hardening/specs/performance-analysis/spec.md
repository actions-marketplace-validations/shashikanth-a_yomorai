# Spec Delta

## ADDED Requirements

### Requirement: Performance measurement off the critical path
ID PERF-006. Performance measurement SHALL start once both deployments are known and run concurrently with the browser and comparison stages, in its own durable step or on separate runners, without delaying other results. The report SHALL be published when those are ready and updated with performance results when measurement finishes, PERF-003 unchanged; measurement unfinished at the duration limit SHALL be an evidence gap, never a pass.

#### Scenario: Slow measurement
- **WHEN** browser stages and classification finish while performance runs are still in progress
- **THEN** the report is published with performance marked as pending and is updated with the performance results when they arrive
