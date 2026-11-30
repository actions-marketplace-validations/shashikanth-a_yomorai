# Spec Delta

## Purpose

Lets reviews reach protected pages using dedicated test identities, or a human for MFA/SSO/CAPTCHA, while keeping credentials isolated, encrypted and away from logs, models and browser content.

## ADDED Requirements

### Requirement: Authentication modes
ID AUTH-001. Each route or scenario SHALL use one of `public`, `authenticated` (scripted login flow or stored browser state for a dedicated test identity) or `human_assisted` (review pauses until a human completes login).

#### Scenario: Public route
- **WHEN** a scenario's profile is `public`
- **THEN** no credentials are loaded for its execution

### Requirement: Human-assisted pause and resume
ID AUTH-002. In `human_assisted` mode the review SHALL pause with status `awaiting_human_auth`, notify maintainers with a time-limited link to a live remote session or local browser, resume when login is confirmed, and time out to `failed` with `human_auth_timeout` after the configured period.

#### Scenario: Human completes MFA
- **WHEN** a maintainer completes MFA in the provided session before the timeout
- **THEN** the review resumes and the resulting state is used only for that execution

### Requirement: No bypass of MFA or CAPTCHA
ID AUTH-003 (critical). Yomorai SHALL NOT attempt to solve, bypass or automate CAPTCHA or MFA challenges; when one is detected in an `authenticated` flow the scenario SHALL stop with `auth_challenge_detected`.

#### Scenario: CAPTCHA appears
- **WHEN** a scripted login encounters a CAPTCHA
- **THEN** the login stops, no solving is attempted and the scenario fails with `auth_challenge_detected`

### Requirement: Secret storage and isolation
ID AUTH-004 (critical). Credentials and storage states SHALL be stored only in the deployment's secret store or encrypted at rest (AES-GCM with a customer-held key), scoped by repository and environment, decrypted only inside the execution that needs them, and never written to logs, evidence, reports or repository files.

#### Scenario: Log scan
- **WHEN** an authenticated review completes
- **THEN** a scan of all logs, evidence and reports for the configured secret values finds no occurrence

### Requirement: Production identities are read-only
ID AUTH-005 (critical). Authentication profiles for production SHALL be declared `read_only: true`; Yomorai SHALL refuse to load a production profile without that declaration, and the production request guard SHALL remain active for authenticated executions.

#### Scenario: Profile missing declaration
- **WHEN** a production profile lacks `read_only: true`
- **THEN** configuration validation fails and no production scenario uses it

### Requirement: Credential origin binding
ID AUTH-006 (critical). Credentials and cookies SHALL be applied only to the origins declared in the profile; page scripts SHALL have no API through which to request credentials from Yomorai.

#### Scenario: Cross-origin cookie
- **WHEN** a profile declares origin `app.example.com`
- **THEN** its cookies are never set for any other origin in the browser context
