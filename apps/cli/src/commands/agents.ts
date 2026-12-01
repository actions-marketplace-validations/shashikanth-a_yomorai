import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Command } from 'commander';
import { YomoraiError } from '@yomorai/schemas';
import { EXIT, CliExit } from '../io.ts';
import type { Ctx } from './context.ts';

/** From a clone: the MCP application's entry. From the npm package: mcp.js beside the bundle (scripts/build-npm.ts). */
const MCP_ENTRIES = ['../../../mcp/src/main.ts', './mcp.js'];

export function registerMcp(program: Command, _ctx: Ctx): void {
  program
    .command('mcp')
    .description('Start the MCP server for coding agents on stdio (YOMORAI_URL and YOMORAI_TOKEN select the remote backend)')
    .action(async () => {
      for (const entry of MCP_ENTRIES) {
        try {
          // The server owns stdin and stdout from here on, until the client disconnects.
          await import(/* @vite-ignore */ new URL(entry, import.meta.url).href);
          return new Promise<never>(() => {});
        } catch (error) {
          if (!(error instanceof Error && /Cannot find module|ERR_MODULE_NOT_FOUND/.test(String((error as { code?: string }).code ?? error.message)))) throw error;
        }
      }
      throw new YomoraiError('invalid_config', 'The MCP server is not available in this installation.');
    });
}

export function registerInstallBrowser(program: Command, ctx: Ctx): void {
  program
    .command('install-browser')
    .description('Install the Chromium build that the Playwright version reviews run with expects (once per machine)')
    .option('--with-deps', 'also install the system libraries Chromium needs (Linux; may ask for sudo)')
    .action((flags: { withDeps?: boolean }) => {
      // cli.js is not in Playwright's exports; it sits beside its package.json.
      const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
      const r = spawnSync(process.execPath, [cli, 'install', ...(flags.withDeps ? ['--with-deps'] : []), 'chromium'], { stdio: 'inherit', env: ctx.io.env as NodeJS.ProcessEnv });
      if (r.status !== 0) throw new CliExit(EXIT.incomplete);
    });
}
