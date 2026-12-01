import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { CONFIG_FILENAMES, loadConfig, type LoadedConfig } from '@yomorai/core';
import { YomoraiError } from '@yomorai/schemas';
import type { Io } from './io.ts';

/** `.yomorai/project.json`: which repository this directory is, and which deployment it talks to. */
export interface ProjectLink {
  repository?: string;
  url?: string;
}

export const PROJECT_FILE = join('.yomorai', 'project.json');
export const DEFAULT_DATA_DIR = join('.yomorai', 'data');
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const abs = (io: Pick<Io, 'cwd'>, path: string): string => (isAbsolute(path) ? path : resolve(io.cwd, path));

export function assertRepository(value: string): string {
  if (!REPOSITORY.test(value)) throw new YomoraiError('invalid_input', 'Expected a repository as owner/name, got "' + value + '".');
  return value;
}

export function readProject(io: Pick<Io, 'cwd'>): ProjectLink {
  const path = abs(io, PROJECT_FILE);
  if (!existsSync(path)) return {};
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as ProjectLink | null;
    return value && typeof value === 'object'
      ? { ...(typeof value.repository === 'string' ? { repository: value.repository } : {}), ...(typeof value.url === 'string' ? { url: value.url } : {}) }
      : {};
  } catch {
    throw new YomoraiError('invalid_config', PROJECT_FILE + ' is not valid JSON.');
  }
}

export function writeProject(io: Pick<Io, 'cwd'>, link: ProjectLink, dir = io.cwd): string {
  const path = join(isAbsolute(dir) ? dir : resolve(io.cwd, dir), PROJECT_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(link, null, 2) + '\n');
  return path;
}

export const dataDirFor = (io: Pick<Io, 'cwd'>, option?: string): string => abs(io, option ?? DEFAULT_DATA_DIR);

/** The configuration file named by `--config`, or the first conventional one in the working directory. */
export function findConfigFile(io: Pick<Io, 'cwd'>, explicit?: string): string | null {
  if (explicit) {
    const path = abs(io, explicit);
    if (!existsSync(path)) throw new YomoraiError('invalid_config', 'Configuration file not found: ' + path);
    return path;
  }
  for (const name of CONFIG_FILENAMES) {
    const path = abs(io, name);
    if (existsSync(path)) return path;
  }
  return null;
}

export async function readConfigFile(path: string): Promise<LoadedConfig> {
  try {
    return await loadConfig(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof YomoraiError) throw new YomoraiError(error.code, path + ': ' + error.message, { details: error.details });
    throw error;
  }
}

/* -------------------------------------------------------------- credentials */

interface CredentialsFile {
  deployments: Record<string, { token: string }>;
}

export function credentialsPath(io: Pick<Io, 'env' | 'home'>): string {
  const base = io.env.XDG_CONFIG_HOME ?? join(io.home ?? io.env.HOME ?? homedir(), '.config');
  return join(base, 'yomorai', 'credentials.json');
}

export const deploymentKey = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    throw new YomoraiError('invalid_input', 'Not a valid deployment URL: ' + url);
  }
};

function readCredentials(io: Pick<Io, 'env' | 'home'>): CredentialsFile {
  const path = credentialsPath(io);
  if (!existsSync(path)) return { deployments: {} };
  // The file holds bearer tokens: refuse one that other users can read.
  if (process.platform !== 'win32' && (statSync(path).mode & 0o077) !== 0) {
    throw new YomoraiError('invalid_config', path + ' is readable by other users. Run: chmod 600 ' + path);
  }
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<CredentialsFile> | null;
    return { deployments: value && typeof value.deployments === 'object' && value.deployments ? value.deployments : {} };
  } catch {
    throw new YomoraiError('invalid_config', path + ' is not valid JSON.');
  }
}

export function storedToken(io: Pick<Io, 'env' | 'home'>, url: string): string | null {
  const token = readCredentials(io).deployments[deploymentKey(url)]?.token;
  return typeof token === 'string' && token ? token : null;
}

export function storeToken(io: Pick<Io, 'env' | 'home'>, url: string, token: string): string {
  const path = credentialsPath(io);
  const file = readCredentials(io);
  file.deployments[deploymentKey(url)] = { token };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(file, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}
