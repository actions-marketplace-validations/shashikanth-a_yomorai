import type { BlobStore } from '@yomorai/core';
import { YomoraiError } from '@yomorai/schemas';
import { sha256Hex } from '@yomorai/security';

const KEY = /^[0-9a-f]{64}$/;

/** Blob keys are lowercase SHA-256 hex digests and nothing else (also keeps keys safe to use in paths). */
export function assertBlobKey(sha256: string): void {
  if (!KEY.test(sha256)) throw new YomoraiError('invalid_input', 'blob key must be a lowercase SHA-256 hex digest');
}

/** STORE-002: an object may only be stored under the hash of its own bytes. */
export async function assertBlobContent(sha256: string, bytes: Uint8Array): Promise<void> {
  assertBlobKey(sha256);
  const actual = await sha256Hex(bytes);
  if (actual !== sha256) {
    throw new YomoraiError('invalid_input', `blob key ${sha256} does not match the content hash ${actual}`);
  }
}

export interface MemoryBlobObject {
  bytes: Uint8Array;
  contentType: string;
}

/** In-memory blob store for tests and ephemeral hosts. */
export class MemoryBlobStore implements BlobStore {
  private readonly objects: Map<string, MemoryBlobObject>;

  /** The backing map may be supplied so that tests can inspect or corrupt stored objects. */
  constructor(objects: Map<string, MemoryBlobObject> = new Map()) {
    this.objects = objects;
  }

  async put(sha256: string, bytes: Uint8Array, contentType: string): Promise<{ created: boolean }> {
    await assertBlobContent(sha256, bytes);
    if (this.objects.has(sha256)) return { created: false };
    this.objects.set(sha256, { bytes: bytes.slice(), contentType });
    return { created: true };
  }

  async get(sha256: string): Promise<Uint8Array | null> {
    assertBlobKey(sha256);
    return this.objects.get(sha256)?.bytes.slice() ?? null;
  }

  async has(sha256: string): Promise<boolean> {
    assertBlobKey(sha256);
    return this.objects.has(sha256);
  }

  async delete(sha256: string): Promise<void> {
    assertBlobKey(sha256);
    this.objects.delete(sha256);
  }
}

/** Hash the bytes and store them under that hash. */
export async function putVerified(
  blobs: BlobStore,
  bytes: Uint8Array,
  contentType: string,
): Promise<{ sha256: string; bytes: number; created: boolean }> {
  const sha256 = await sha256Hex(bytes);
  const { created } = await blobs.put(sha256, bytes, contentType);
  return { sha256, bytes: bytes.byteLength, created };
}

/**
 * STORE-002: read an object and recompute its hash. Throws `not_found` when it
 * is absent and `evidence_integrity_failed` when the bytes no longer match.
 */
export async function readVerified(blobs: BlobStore, sha256: string): Promise<Uint8Array> {
  assertBlobKey(sha256);
  const bytes = await blobs.get(sha256);
  if (bytes === null) throw new YomoraiError('not_found', `evidence object ${sha256} does not exist`);
  const actual = await sha256Hex(bytes);
  if (actual !== sha256) {
    throw new YomoraiError('evidence_integrity_failed', `evidence object ${sha256} failed its integrity check`, {
      details: { expected: sha256, actual },
    });
  }
  return bytes;
}
