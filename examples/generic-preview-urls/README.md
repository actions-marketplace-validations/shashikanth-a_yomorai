# Generic preview URLs

[`yomorai.config.yaml`](yomorai.config.yaml) works with any host that
announces the preview on the pull request.

- **Discovery:** first a GitHub deployment of the head commit whose newest
  status is `success` and whose environment matches `Preview*`; otherwise
  the newest comment by `deploy-bot[bot]` matching the pattern, whose first
  capture group is the URL. Without `author`, only comments by bot accounts
  are read, so a participant cannot advertise a URL. A URL whose origin is not
  in `environments.preview.origins` is refused.
- **Production guard:** every request other than GET, HEAD and OPTIONS to
  production is blocked, except the search `POST` listed in `safeRequests`
  with its reason.
- **Masks** exclude two regions that change on every load; each mask is listed
  in the report with its reason.
- **Runtime ignore rules** keep two known console messages out of the
  findings; ignored events are still counted in the report. A pattern
  written as `/…/` is a regular expression.
- **Triggers** limit reviews to pull requests into `main` that touch the
  frontend. A created review still waits for approval.
- **Budgets** cap one review at $0.50, the repository at $25 a month and the
  installation at $100 a month; performance measurement is off
  (`maxPerformanceRoutes: 0`).
