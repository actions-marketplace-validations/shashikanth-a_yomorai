# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's "Report a vulnerability" button on the repository's Security tab. Do not open a public issue or pull request.

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an acknowledgement within five working days.

## Scope

Yomorai runs in your own accounts; there is no hosted Yomorai service to attack. In scope are flaws in this repository's code that could, in a deployment that follows the documentation:

- start a review without a valid maintainer approval of the exact commit;
- expose test credentials, tokens or other secrets to a reviewed page, a model provider, logs, evidence or reports;
- let a review change data in a production environment;
- leak browser state between reviews;
- publish a result for the wrong commit, or forge or alter evidence or the audit log;
- exceed a configured budget.

The threat model is in `docs/security/threat-model.md`.

## Supported versions

Only the latest release receives security fixes.
