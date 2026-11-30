# Spec Delta

## ADDED Requirements

### Requirement: Opt-in production baseline pre-capture
ID AUTHZ-008 (critical). Yomorai SHALL offer a repository setting, off by default, to capture production baselines when the default branch deploys. Enabling it SHALL require maintainer permission and be audited, and its documentation SHALL state that it executes against production before and independently of pull-request approval. It SHALL run only configured production scenarios at the deployed default-branch commit under the production guard (SCEN-003), within the budget.

#### Scenario: Default
- **WHEN** a repository has not changed the setting
- **THEN** nothing is executed when the default branch deploys

#### Scenario: Enabled by a maintainer
- **WHEN** a maintainer enables pre-capture and the default branch deploys commit `abc123`
- **THEN** configured production scenarios run at `abc123` under the production guard, an audit record names the maintainer who enabled it, and a later review whose production is `abc123` may reuse those executions

#### Scenario: Non-maintainer
- **WHEN** a user without maintainer permission tries to enable pre-capture
- **THEN** the change is refused and the denial is audited

#### Scenario: Never pull-request code
- **WHEN** pre-capture is enabled and a pull request is opened
- **THEN** pre-capture never executes preview deployments or pull-request code, and its results enter the baseline cache only under STORE-006 key rules
