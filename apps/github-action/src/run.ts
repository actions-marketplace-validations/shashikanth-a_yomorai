/**
 * Entry point of the composite action: `node src/run.ts`. Inputs arrive as
 * `YOMORAI_INPUT_*` environment variables (action.yml sets them), never
 * interpolated into a shell command.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forward } from './forward.ts';
import { error, InputError, publish, readInputs, type ActionIo, type ActionResult } from './io.ts';
import { local, type CliRunner } from './local.ts';

export const UNSAFE_TRIGGER =
  'This action does not run on pull_request_target: that event gives a workflow the repository\'s secrets and a writable token while a pull request from anyone is in play. ' +
  'Trigger the workflow on pull_request instead. For pull requests from forks, a maintainer starts the review with `/yomorai review`.';

/** Run the action with the given surroundings. Never throws; the result carries the exit code. */
export async function run(io: ActionIo, runCli: CliRunner): Promise<ActionResult> {
  let result: ActionResult;
  try {
    // Enforced here as well as in action.yml, so the scripts are safe however they are invoked.
    if (io.env.GITHUB_EVENT_NAME === 'pull_request_target') throw new InputError(UNSAFE_TRIGGER);
    const inputs = readInputs(io);
    result = inputs.mode === 'forward' ? await forward(io, inputs) : await local(io, inputs, runCli);
  } catch (cause) {
    const message = cause instanceof InputError ? cause.message : 'The action failed unexpectedly (' + (cause instanceof Error ? cause.name : 'error') + ').';
    error(io, message);
    result = { exitCode: 1, outputs: { 'review-id': '', conclusion: 'error' }, message };
  }
  publish(io, result);
  return result;
}

/** Runs the CLI of this checkout in an empty working directory, so it reads nothing from the workspace. */
function cliRunner(env: NodeJS.ProcessEnv): CliRunner {
  const bin = fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url));
  const cwd = join(env.RUNNER_TEMP ?? process.cwd(), 'yomorai-review');
  // The action's own inputs are not the CLI's business.
  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('YOMORAI_INPUT_')));
  return (args) =>
    new Promise((resolve) => {
      mkdirSync(cwd, { recursive: true });
      // Progress and diagnostics (stderr) go straight to the job log; stdout is the JSON document.
      const child = spawn(process.execPath, [bin, ...args], { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'inherit'] });
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
      child.on('error', () => resolve({ code: 127, stdout }));
      child.on('close', (code) => resolve({ code: code ?? 1, stdout }));
    });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const io: ActionIo = {
    env: process.env,
    fetch,
    log: (line) => void process.stdout.write(line + '\n'),
    readFile: (path) => readFileSync(path, 'utf8'),
    appendFile: (path, text) => appendFileSync(path, text),
  };
  process.exitCode = (await run(io, cliRunner(process.env))).exitCode;
}
