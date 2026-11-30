import type { BlobStore } from '@yomorai/core';
import { assertBlobContent, assertBlobKey } from '@yomorai/storage';

/** The part of the R2 bucket binding this store uses, declared structurally. */
export interface R2PutOptionsLike {
  onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

export interface R2BucketLike {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  /** Resolves to null when `onlyIf` was not satisfied. */
  put(key: string, value: Uint8Array | ArrayBuffer, options?: R2PutOptionsLike): Promise<object | null>;
  head(key: string): Promise<object | null>;
  delete(key: string): Promise<void>;
}

/**
 * Content-addressed evidence in R2 under `evidence/sha256/<hash>` (STORE-001).
 *
 * Write-once (STORE-003): an existing object is never written again (`head`),
 * and the write itself is a conditional create (`If-None-Match: *`), so two
 * concurrent writers cannot replace each other's object; a null result means
 * the object already existed. That the binding honours the conditional create
 * is covered by a live conformance check during deployment, not by unit tests.
 */
export class R2BlobStore implements BlobStore {
  private readonly bucket: R2BucketLike;
  private readonly prefix: string;

  constructor(bucket: R2BucketLike, prefix = 'evidence/sha256/') {
    this.bucket = bucket;
    this.prefix = prefix;
  }

  keyFor(sha256: string): string {
    assertBlobKey(sha256);
    return this.prefix + sha256;
  }

  async put(sha256: string, bytes: Uint8Array, contentType: string): Promise<{ created: boolean }> {
    await assertBlobContent(sha256, bytes);
    const key = this.keyFor(sha256);
    if ((await this.bucket.head(key)) !== null) return { created: false };
    const stored = await this.bucket.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType },
      customMetadata: { sha256 },
    });
    return { created: stored !== null };
  }

  async get(sha256: string): Promise<Uint8Array | null> {
    const object = await this.bucket.get(this.keyFor(sha256));
    return object === null ? null : new Uint8Array(await object.arrayBuffer());
  }

  async has(sha256: string): Promise<boolean> {
    return (await this.bucket.head(this.keyFor(sha256))) !== null;
  }

  async delete(sha256: string): Promise<void> {
    await this.bucket.delete(this.keyFor(sha256));
  }
}
