/**
 * AUTH-004: what an authentication profile keeps secret, encrypted at rest.
 *
 * The plaintext is JSON of `{ credentials?, storageState? }`. It is encrypted
 * with AES-256-GCM under the deployment's profile key, with the repository,
 * environment and profile id as additional authenticated data, so a stored
 * row copied to another repository, environment or profile does not decrypt.
 */
import type { Clock, MetadataStore } from '@yomorai/core';
import { YomoraiError, type Environment } from '@yomorai/schemas';
import { decryptBlob, encryptBlob, profileAad, type EncryptedBlob } from '@yomorai/security';

/** Name of the deployment secret holding the 32-byte profile key as 64 hex characters. */
export const PROFILE_KEY_SECRET = 'YOMORAI_PROFILE_KEY';

export interface ProfileSecretPayload {
  /** Named values a login flow types, referenced as `{{credentials.<name>}}`. */
  credentials?: Record<string, string>;
  /** A browser storage state (cookies and local storage) for a dedicated test identity. */
  storageState?: unknown;
}

export interface ProfileRef {
  repository: string;
  environment: Environment;
  profileId: string;
}

export async function saveProfileSecret(
  input: ProfileRef & {
    store: Pick<MetadataStore, 'putAuthProfile'>;
    keyHex: string;
    keyVersion: string;
    payload: ProfileSecretPayload;
    clock: Clock;
  },
): Promise<void> {
  const { repository, environment, profileId } = input;
  const blob = await encryptBlob(input.keyHex, input.keyVersion, profileAad(repository, environment, profileId), JSON.stringify(input.payload));
  await input.store.putAuthProfile({ repository, environment, profileId, encrypted: JSON.stringify(blob), keyVersion: input.keyVersion, updatedAt: new Date(input.clock.now()).toISOString() });
}

/**
 * Returns the decrypted payload, or null when nothing is stored for this
 * profile. Throws `invalid_config` when the stored blob does not decrypt:
 * wrong key, tampering, or a blob that belongs to another repository,
 * environment or profile. The error never carries key or plaintext material.
 */
export async function loadProfileSecret(input: ProfileRef & { store: Pick<MetadataStore, 'getAuthProfile'>; keyHex: string }): Promise<ProfileSecretPayload | null> {
  const { repository, environment, profileId } = input;
  const row = await input.store.getAuthProfile(repository, environment, profileId);
  if (!row) return null;
  const unreadable = () =>
    new YomoraiError(
      'invalid_config',
      'The stored secret for authentication profile "' +
        profileId +
        '" (' +
        environment +
        ') could not be decrypted. It was stored with another key, was altered, or belongs to a different repository, environment or profile.',
    );
  let plaintext: string;
  try {
    plaintext = await decryptBlob(input.keyHex, profileAad(repository, environment, profileId), JSON.parse(row.encrypted) as EncryptedBlob);
  } catch {
    throw unreadable();
  }
  let payload: unknown;
  try {
    payload = JSON.parse(plaintext);
  } catch {
    throw unreadable();
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw unreadable();
  return payload as ProfileSecretPayload;
}

/**
 * Every value in a payload that must never appear in a log, evidence item or
 * report: credential values, cookie values and stored web-storage values.
 * Hosts add these to the redactor's secret values before using the profile.
 */
export function secretValuesOf(payload: ProfileSecretPayload | null | undefined): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string' && v.length >= 4) out.add(v);
  };
  for (const v of Object.values(payload?.credentials ?? {})) add(v);
  const state = payload?.storageState as { cookies?: { value?: unknown }[]; origins?: { localStorage?: { value?: unknown }[] }[] } | null | undefined;
  if (state && typeof state === 'object') {
    for (const c of Array.isArray(state.cookies) ? state.cookies : []) add(c?.value);
    for (const o of Array.isArray(state.origins) ? state.origins : []) for (const e of Array.isArray(o?.localStorage) ? o.localStorage : []) add(e?.value);
  }
  return [...out];
}
