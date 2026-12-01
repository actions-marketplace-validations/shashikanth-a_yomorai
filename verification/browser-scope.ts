/**
 * Every browser a verification run starts, found and stopped when it ends.
 *
 * A run gets a temporary directory of its own and becomes its TMPDIR, which
 * every process it starts inherits. Chromium keeps its profile in a temporary
 * directory (Playwright's `playwright_chromiumdev_profile-*`, chrome-launcher's
 * `lighthouse.*`), so a browser the run started names that directory on its
 * command line, wherever in the process tree it ended up (a browser whose
 * parent was killed is re-parented to init). When the run ends, any such
 * browser still alive, and every process below it, is a leak: it is reported
 * and killed.
 *
 * Scopes nest: a run inside a run (vitest inside `pnpm verify`, a mutant's
 * test run inside the mutation runner) uses the outer scope, and only the
 * outermost one checks, so concurrent stages are never mistaken for leaks.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SCOPE_ENV = 'YOMORAI_BROWSER_SCOPE';
/** Set when TMPDIR was moved into the scope: where temporary files went before. */
const OUTER_TMP_ENV = 'YOMORAI_OUTER_TMPDIR';

export interface BrowserProcess {
  pid: number;
  ppid: number;
  command: string;
}

const BROWSER = /chrom(e|ium)|headless_shell/i;

function processes(): BrowserProcess[] {
  let out = '';
  try {
    out = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return [];
  }
  return out.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3]! }] : [];
  });
}

/** Browser processes started inside `scope` that are still alive, with every process below them. */
export function browsersIn(scope: string): BrowserProcess[] {
  const all = processes();
  const found = new Map<number, BrowserProcess>();
  for (const p of all) if (p.command.includes(scope) && BROWSER.test(p.command) && p.pid !== process.pid) found.set(p.pid, p);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) {
      if (!found.has(p.pid) && found.has(p.ppid)) {
        found.set(p.pid, p);
        grew = true;
      }
    }
  }
  return [...found.values()];
}

/** Kills the given processes (SIGKILL; they are leaks, not work to finish). */
export function kill(list: BrowserProcess[]): void {
  for (const p of list) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

export interface Scope {
  dir: string;
  /** This scope made the directory (it is the outermost run) and checks it at the end. */
  owner: boolean;
  /** Kills what is still running in the scope and returns it (the leaks); removes the directory when it owns it. */
  close(): BrowserProcess[];
}

/**
 * Opens the scope of this run, or joins the one this process inherited.
 * Moves TMPDIR (of this process, and so of everything it starts) into it.
 */
export function openScope(label: string): Scope {
  const inherited = process.env[SCOPE_ENV];
  if (inherited) return { dir: inherited, owner: false, close: () => [] };
  const outer = tmpdir();
  const dir = mkdtempSync(join(outer, `yomorai-${label}-`));
  process.env[SCOPE_ENV] = dir;
  process.env[OUTER_TMP_ENV] = outer;
  process.env.TMPDIR = dir;
  return {
    dir,
    owner: true,
    close() {
      // A browser closing as the run ends gets a moment to finish on its own.
      let left = browsersIn(dir);
      for (let i = 0; i < 20 && left.length; i++) {
        execFileSync('sleep', ['0.1']);
        left = browsersIn(dir);
      }
      kill(left);
      process.env.TMPDIR = outer;
      delete process.env[SCOPE_ENV];
      delete process.env[OUTER_TMP_ENV];
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // a process that was just killed may still hold a file for a moment
      }
      return left;
    },
  };
}

/** The temporary directory outside any scope: for caches that must outlive a run. */
export const outerTmpdir = (): string => process.env[OUTER_TMP_ENV] ?? tmpdir();

export const describeLeaks = (list: BrowserProcess[]): string =>
  `${list.length} browser process(es) were still running when the run ended (now killed):\n` +
  list
    .slice(0, 20)
    .map((p) => `  ${p.pid} ${p.command.slice(0, 160)}`)
    .join('\n');
