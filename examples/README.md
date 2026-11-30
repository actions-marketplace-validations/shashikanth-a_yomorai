# Examples

Each configuration is complete and validates against the schema
(`verification/acceptance/docs.test.ts` loads every one of them). Replace the
`example.com` origins, account ids and names with your own.

| Directory | Shows |
|---|---|
| [`nextjs-cloudflare-pages/`](nextjs-cloudflare-pages/README.md) | Cloudflare Pages discovery, Next.js filesystem routes, two viewports, a critical scripted scenario, Lighthouse on two routes |
| [`generic-preview-urls/`](generic-preview-urls/README.md) | GitHub deployments and bot-comment discovery, masks, a runtime ignore rule, trigger filters, budgets |
| [`authenticated-app/`](authenticated-app/README.md) | Scripted login with `{{credentials.*}}`, a read-only production profile, a human-assisted profile, safe-request allowlist, seed sets |
| [`workflows/yomorai.yml`](workflows/yomorai.yml) | A GitHub Actions workflow using the Yomorai action in both modes (see [the action's documentation](../docs/github-action.md)) |

Every key is described in the [configuration reference](../docs/configuration.md).
