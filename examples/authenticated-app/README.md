# Authenticated application

[`yomorai.config.yaml`](yomorai.config.yaml) reviews pages that need a
signed-in user.

- **Credentials are not in the file.** A maintainer stores them for each
  profile with
  `PUT /api/repos/:owner/:repo/auth-profiles/:environment/:profileId`
  (body `{ "credentials": { "email": "…", "password": "…" } }`). The
  deployment encrypts them with `YOMORAI_PROFILE_KEY` (AES-256-GCM, bound to
  repository, environment and profile). The login flow refers to them as
  `{{credentials.email}}`; only the text of a `type` step is substituted.
- **`preview-user`** signs in on staging with a scripted login.
- **`production-viewer`** signs in on production. A production profile must
  declare `readOnly: true` or the file is rejected, and the production guard
  still blocks every state-changing request that is not in `safeRequests`
  (here: the session request and GraphQL queries, each with its reason).
- **`preview-sso`** is `human_assisted`: the review pauses until a person
  signs in, for at most 20 minutes. Yomorai never attempts a CAPTCHA or an MFA
  challenge.
- **Seed sets:** `/orders` and the `orders-list` scenario require
  `demo-orders`; an environment that does not list it reports them
  `precondition_unavailable`.
- **Forks:** profiles are not used for pull requests from forks.

**Limitations in this release** (see [Status](../../docs/status.md)):

- A scenario or route that names a profile runs only in that profile's
  environment; the other side is `precondition_unavailable`, so the result is
  one-sided evidence, not a comparison.
- Scripted (`authenticated`) profiles are used by the Cloudflare deployment.
  `human_assisted` profiles are not: the deployment has no remote live-view
  channel yet, so a review that needs one fails. The human-assisted flow
  exists in the engine library with a visible local browser and is exercised
  only by the end-to-end tests.
- Neither `yomorai review` nor the MCP server uses authentication profiles.
