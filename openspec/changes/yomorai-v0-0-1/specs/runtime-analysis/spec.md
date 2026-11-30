# Spec Delta

## Purpose

Collects console output, uncaught errors and network failures in both environments and surfaces those that the PR introduces, without ever suppressing them.

## ADDED Requirements

### Requirement: Runtime evidence collection
ID RUNTIME-001. Yomorai SHALL record console errors and warnings, uncaught exceptions, unhandled promise rejections, failed requests (network errors and HTTP 4xx/5xx), blocked requests and CSP violations, each with scenario step, URL and timestamp.

#### Scenario: Uncaught exception
- **WHEN** clicking a tab throws `TypeError` in preview
- **THEN** the exception, its message, stack (if available) and triggering step are recorded

### Requirement: Introduced-error detection
ID RUNTIME-002. Runtime events SHALL be normalized (stripping volatile IDs, hashes and timestamps) and compared; events present in preview but not production SHALL be reported as introduced, and the reverse as resolved.

#### Scenario: Error only in preview
- **WHEN** preview logs `Cannot read properties of undefined` that production does not
- **THEN** an introduced runtime error is reported with both environments' event lists as evidence

### Requirement: No suppression of runtime errors
ID RUNTIME-003 (critical). Runtime errors SHALL NOT be dropped by filtering, sampling or model output; ignore rules SHALL only apply when explicitly configured, and ignored events SHALL be counted and listed in the report.

#### Scenario: Configured ignore rule
- **WHEN** a configured rule ignores a third-party analytics warning
- **THEN** the warning is excluded from findings but appears in the report's ignored-events count and list
