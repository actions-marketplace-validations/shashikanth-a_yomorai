import type { SecretStore } from '@yomorai/core';

const NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * Worker secrets and variables as a `SecretStore`. Only string values under
 * conventional names are visible; bindings (objects) never are.
 */
export function envSecretStore(env: object): SecretStore {
  const values = env as Record<string, unknown>;
  return {
    async get(name) {
      if (!NAME.test(name)) return null;
      const value = values[name];
      return typeof value === 'string' && value !== '' ? value : null;
    },
  };
}

/** The values of the named secrets that are set, for redaction of logs, traces and evidence. */
export function secretValues(env: object, names: readonly string[]): string[] {
  const values = env as Record<string, unknown>;
  return names.map((n) => values[n]).filter((v): v is string => typeof v === 'string' && v.length >= 6);
}
