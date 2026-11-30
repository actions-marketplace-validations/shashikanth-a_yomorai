# Spec Delta

## ADDED Requirements

### Requirement: Production baseline cache
ID STORE-006 (critical). Production executions SHALL be reused across reviews only through a cache keyed by production commit SHA, scenario step hash (with its production stop point), viewport profile, browser version, auth profile and version, and analysis and masking configuration hash; only on an exact key match, within the time-to-live (default 30 min), while production still reports that commit, for the same repository. Reuse SHALL be recorded with the originating review and execution.

#### Scenario: Re-push with unchanged production
- **WHEN** a pull request is pushed again within 30 minutes and production still reports the same commit
- **THEN** production executions with identical keys are reused and marked as reused from the earlier review, and preview executions run anew

#### Scenario: Production deployed in between
- **WHEN** production reports a different commit than the cached entry
- **THEN** no entry is reused and production is executed again

#### Scenario: Configuration changed
- **WHEN** the masking configuration changes between two reviews
- **THEN** the configuration hash differs and no cached production execution is used

#### Scenario: Failed or tampered entry
- **WHEN** a cached capture was partial, or its stored evidence hash no longer verifies
- **THEN** the entry is invalidated and production is executed again

#### Scenario: Retention of reused evidence
- **WHEN** a reused execution's originating review reaches its retention limit
- **THEN** the evidence is deleted on that schedule and the entry is no longer used
