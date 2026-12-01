# yomorai

Intent-aware frontend pull-request reviews. Yomorai opens your production site
and the pull request's preview in real browsers, compares them (pixels, DOM,
accessibility, behaviour, runtime errors, performance), and tells the changes
the pull request meant to make from the ones it did not.

## Try it

Requires Node 26 or newer.

```sh
npx playwright install chromium        # once: the browser reviews run in
npx yomorai review --production https://example.com --preview https://pr-42.example.com
```

Local servers work too (`http://localhost:4173`). Add `--pr 42 --repo owner/name`
with `GITHUB_TOKEN` set to read the pull request, so intended changes can be
recognised; add `--json` for machine-readable output. `npx yomorai --help` lists
every command.

## For coding agents (MCP)

```json
{
  "mcpServers": {
    "yomorai": { "command": "npx", "args": ["-y", "yomorai", "mcp"] }
  }
}
```

The agent can then serve a baseline and a changed build and call
`verify_change` to see what its change did to the page, fix, and call it again.

## More

Reviews on every pull request (GitHub Action), self-hosting on Cloudflare,
configuration and the security model: https://github.com/shashikanth-a/yomorai

MIT licensed.
