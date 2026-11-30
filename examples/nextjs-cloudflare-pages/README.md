# Next.js on Cloudflare Pages

[`yomorai.config.yaml`](yomorai.config.yaml) configures a Next.js application
whose previews are Cloudflare Pages deployments.

- **Production** is a fixed URL (`static`) with a build-identifier path, so
  the review records which commit production was built from.
- **Preview** is looked up in the Pages project by the pull request's head
  commit (`cloudflare-pages`). The deployment needs the `CLOUDFLARE_API_TOKEN`
  secret for this lookup.
- **Routes** are read from the Next.js source tree (`framework: next`);
  `/`, `/pricing` and `/checkout` are always visited, and `/` and `/pricing`
  are measured with Lighthouse (`maxPerformanceRoutes: 2`). `/pricing`
  declares an interaction so that INP can be measured.
- **Viewports:** the built-in `desktop-1440` and a custom `tablet-820`.
- **Scenario** `checkout-form` fills the delivery form. Production runs it up
  to the step that would send a request that changes data; the rest runs in
  preview only and is reported as such.

**Limitation.** Origins are exact. The Pages API returns each preview at its
own hostname (`<hash>.<project>.pages.dev`), which you cannot list in
advance, so a preview whose hostname is not in `environments.preview.origins`
is rejected with `origin_not_allowed`. Until origin patterns exist, use the
GitHub-deployments or comment source with a stable preview hostname (see
[`../generic-preview-urls`](../generic-preview-urls/README.md)), or run the
review locally with explicit URLs. See [Status](../../docs/status.md).
