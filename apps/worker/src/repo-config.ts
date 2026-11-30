import { CONFIG_FILENAMES, loadConfig, type GitHubPort, type LoadedConfig, type MetadataStore } from '@yomorai/core';
import { YomoraiError } from '@yomorai/schemas';
import type { RepoSetup } from './repo-core.ts';

/**
 * Where a repository's configuration comes from in a deployment.
 *
 * The file on the DEFAULT BRANCH wins; the configuration saved through the
 * dashboard is used when the repository has no file. The pull request's own
 * branch is never read, so a pull request cannot loosen the policy that
 * governs it (AUTHZ-005).
 *
 * A file that is in force is copied into the database as a configuration
 * version, so the dashboard shows what actually applies.
 */

export interface EffectiveConfig extends LoadedConfig {
  source: 'default_branch' | 'dashboard';
  isOrgRepo: boolean;
  defaultBranch: string;
}

const FILE_AUTHOR = 'default-branch';
const MAX_CONFIG_BYTES = 256 * 1024;

export async function effectiveConfig(github: GitHubPort, store: Pick<MetadataStore, 'getConfig' | 'saveConfig'>, repository: string): Promise<EffectiveConfig | null> {
  const repo = await github.getRepository(repository);
  for (const name of CONFIG_FILENAMES) {
    const text = await github.getFile(repository, name, repo.defaultBranch);
    if (text === null) continue;
    if (text.length > MAX_CONFIG_BYTES) throw new YomoraiError('invalid_config', name + ' on ' + repo.defaultBranch + ' is too large to be a configuration file.');
    // An invalid file is an error, not a reason to fall back: falling back could silently apply a different policy.
    const loaded = await loadConfig(text);
    const latest = await store.getConfig(repository);
    if (latest?.version !== loaded.version) await store.saveConfig(repository, loaded.version, loaded.config, FILE_AUTHOR);
    return { ...loaded, source: 'default_branch', isOrgRepo: repo.isOrgRepo, defaultBranch: repo.defaultBranch };
  }
  const saved = await store.getConfig(repository);
  if (!saved) return null;
  return { config: saved.config, version: saved.version, source: 'dashboard', isOrgRepo: repo.isOrgRepo, defaultBranch: repo.defaultBranch };
}

export const setupFrom = (repository: string, effective: EffectiveConfig, installationId: string | null): RepoSetup => ({
  repository,
  isOrgRepo: effective.isOrgRepo,
  policy: { triggers: effective.config.triggers, trust: effective.config.trust },
  configVersion: effective.version,
  installationId,
});

/** The installation a repository belongs to, remembered from webhook deliveries. */
export const installationKey = (repository: string): string => 'installation:' + repository.toLowerCase();
