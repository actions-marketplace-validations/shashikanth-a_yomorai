import { parse as parseYaml } from 'yaml';
import { parseRepoConfig, YomoraiError, type ConfigIssue, type RepoConfig } from '@yomorai/schemas';
import { canonicalJson, sha256Hex } from '@yomorai/security';

export const CONFIG_FILENAMES = ['yomorai.config.yaml', 'yomorai.config.yml', 'yomorai.config.json', '.github/yomorai.yaml'];

export interface LoadedConfig {
  config: RepoConfig;
  /** Content hash of the normalized configuration; recorded on every review for reproducibility. */
  version: string;
}

/**
 * Parse and validate repository configuration from YAML or JSON text.
 *
 * Configuration is data only. It is never executed, and the host reads it from
 * the repository's default branch or the dashboard, never from a pull
 * request's head, so a pull request cannot weaken the policy that governs it.
 */
export async function loadConfig(text: string): Promise<LoadedConfig> {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new YomoraiError('invalid_config', 'Configuration is not valid YAML or JSON: ' + (error instanceof Error ? error.message : String(error)));
  }
  return validateConfig(raw);
}

export async function validateConfig(raw: unknown): Promise<LoadedConfig> {
  const result = parseRepoConfig(raw);
  if (!result.ok) {
    throw new YomoraiError('invalid_config', 'Configuration is invalid: ' + formatIssues(result.issues), { details: { issues: result.issues } });
  }
  return { config: result.config, version: (await sha256Hex(canonicalJson(result.config))).slice(0, 16) };
}

export const formatIssues = (issues: ConfigIssue[]): string => issues.map((i) => (i.path ? i.path + ': ' : '') + i.message).join('; ');
