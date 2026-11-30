import type { Command } from 'commander';
import { YomoraiError } from '@yomorai/schemas';
import { assertRepository, deploymentKey, readProject, storeToken, writeProject } from '../project.ts';
import { RemoteClient } from '../remote.ts';
import type { Ctx } from './context.ts';

export function registerConnect(program: Command, ctx: Ctx): void {
  program
    .command('connect')
    .description('Link this directory to a repository and, optionally, a deployment')
    .requiredOption('--repo <owner/name>', 'repository')
    .option('--url <deployment>', 'URL of the deployment')
    .option('--token <token>', 'API token for the deployment (default: YOMORAI_TOKEN); stored with 0600 permissions')
    .option('--json', 'machine-readable output')
    .action(async (flags: { repo: string; url?: string; token?: string; json?: boolean }) => {
      const { io, out } = ctx;
      const repository = assertRepository(flags.repo);
      out.protect(flags.token);
      const url = flags.url ? deploymentKey(flags.url) : undefined;
      const token = flags.token ?? io.env.YOMORAI_TOKEN;
      let verified: { login: string; permission: string | null; canApprove: boolean } | null = null;
      if (url) {
        if (!token) throw new YomoraiError('not_authorized', 'Connecting to a deployment needs an API token: pass --token or set YOMORAI_TOKEN.');
        // The token is checked before anything is stored.
        const me = await new RemoteClient({ baseUrl: url, token, fetch: io.fetch }).me();
        const access = me.repositories.find((r) => r.repository.toLowerCase() === repository.toLowerCase());
        if (!access || access.permission === 'none') throw new YomoraiError('not_authorized', 'The token is valid for ' + me.user.login + ' but gives no access to ' + repository + ' on ' + url + '.');
        verified = { login: me.user.login, permission: access.permission, canApprove: access.canApprove };
      } else if (flags.token) throw new YomoraiError('invalid_input', '--token needs --url: a token belongs to one deployment.');
      const previous = readProject(io);
      const projectPath = writeProject(io, { repository, ...(url ? { url } : previous.url ? { url: previous.url } : {}) });
      const credentials = url && flags.token ? storeToken(io, url, flags.token) : null;
      if (flags.json) return out.json({ repository, url: url ?? previous.url ?? null, project: projectPath, credentials, verified });
      out.out('Linked ' + repository + (url ? ' to ' + url : '') + ' in ' + projectPath + '.');
      if (verified) out.out('Token verified: ' + verified.login + ' has ' + verified.permission + ' permission' + (verified.canApprove ? ' and may approve reviews' : '') + '.');
      if (credentials) out.out('Token stored in ' + credentials + ' (0600).');
    });
}
