#!/usr/bin/env node
// Builds the sample storefront, optionally with a variant overlay applied.
//
//   node scripts/build-variant.mjs <name|baseline> --out <dir>
//
// The app source is copied to a temporary directory, the files under
// fixtures/variants/<name>/overlay/ replace their baseline counterparts, and
// Vite builds the result into <dir>. <dir>/variant.json records which files
// the overlay changed.
import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const variantsDir = resolve(appDir, '..', '..', 'fixtures', 'variants');

/** Everything a build needs; node_modules is linked rather than copied. */
const SOURCE_ENTRIES = ['index.html', 'vite.config.ts', 'tsconfig.json', 'package.json', 'README.md', 'src', 'public'];

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(dir, base = dir) {
  const files = [];
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === '.DS_Store') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path, base)));
    else if (entry.isFile()) files.push(relative(base, path).split(sep).join('/'));
  }
  return files;
}

/**
 * Applies the overlay of `name` on top of the copied source in `workDir`.
 * @returns {Promise<{ path: string, status: 'added' | 'modified' }[]>}
 */
async function applyOverlay(name, workDir) {
  const overlayDir = join(variantsDir, name, 'overlay');
  if (!(await exists(overlayDir))) throw new Error(`Unknown variant "${name}": ${overlayDir} does not exist`);

  const changed = [];
  for (const file of await listFiles(overlayDir)) {
    const target = join(workDir, file);
    const next = await readFile(join(overlayDir, file));
    let status = 'added';
    if (await exists(target)) {
      if ((await readFile(target)).equals(next)) continue;
      status = 'modified';
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, next);
    changed.push({ path: file, status });
  }
  return changed;
}

/**
 * Builds `name` ("baseline" or a directory under fixtures/variants) into `outDir`.
 * @param {string} name
 * @param {string} outDir
 * @returns {Promise<{ name: string, outDir: string, files: { path: string, status: 'added' | 'modified' }[] }>}
 */
export async function buildVariant(name, outDir) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Invalid variant name "${name}"`);
  const out = resolve(outDir);
  const workDir = await mkdtemp(join(tmpdir(), 'larkspur-build-'));
  const modulesLink = join(workDir, 'node_modules');

  try {
    for (const entry of SOURCE_ENTRIES) {
      const source = join(appDir, entry);
      if (await exists(source)) await cp(source, join(workDir, entry), { recursive: true });
    }
    const files = name === 'baseline' ? [] : await applyOverlay(name, workDir);

    await symlink(join(appDir, 'node_modules'), modulesLink, 'dir');
    const require = createRequire(join(appDir, 'package.json'));
    const viteBin = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');

    await mkdir(out, { recursive: true });
    try {
      await run(process.execPath, [viteBin, 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], {
        cwd: workDir,
        env: { ...process.env, NODE_ENV: 'production' },
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      const detail = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
      throw new Error(`vite build failed for "${name}"${detail ? `:\n${detail}` : ''}`, { cause: error });
    }

    await writeFile(join(out, 'variant.json'), `${JSON.stringify({ name, files }, null, 2)}\n`);
    return { name, outDir: out, files };
  } finally {
    if (await exists(modulesLink)) await unlink(modulesLink);
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Names of every variant that has an overlay directory. */
export async function listVariants() {
  const names = [];
  for (const entry of await readdir(variantsDir, { withFileTypes: true })) {
    if (entry.isDirectory() && (await exists(join(variantsDir, entry.name, 'overlay')))) names.push(entry.name);
  }
  return names.sort();
}

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const outDir = outIndex === -1 ? undefined : args[outIndex + 1];
  const name = args.find((arg, index) => !arg.startsWith('--') && index !== outIndex + 1);
  if (!name || !outDir) {
    process.stderr.write('Usage: node scripts/build-variant.mjs <name|baseline> --out <dir>\n');
    process.exit(2);
  }
  const result = await buildVariant(name, outDir);
  process.stdout.write(`Built ${result.name} into ${result.outDir} (${result.files.length} changed file(s))\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
