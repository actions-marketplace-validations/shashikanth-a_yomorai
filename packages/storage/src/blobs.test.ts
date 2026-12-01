import { describe, expect, it } from 'vitest';
import { YomoraiError } from '@yomorai/schemas';
import { sha256Hex } from '@yomorai/security';
import { assertBlobContent, assertBlobKey, MemoryBlobStore, putVerified, readVerified, type MemoryBlobObject } from './blobs.ts';
import { bytesOf } from './testing.ts';

const codeOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'no error',
    (e: unknown) => (e instanceof YomoraiError ? e.code : String(e)),
  );

describe('MemoryBlobStore', () => {
  it('[STORE-002] putVerified computes the key from the content', async () => {
    const blobs = new MemoryBlobStore();
    const bytes = bytesOf('hello');
    expect(await putVerified(blobs, bytes, 'text/plain')).toEqual({
      sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      bytes: 5,
      created: true,
    });
    expect(await putVerified(blobs, bytes, 'text/plain')).toMatchObject({ created: false });
  });

  it('[STORE-002] detects a tampered screenshot', async () => {
    const objects = new Map<string, MemoryBlobObject>();
    const blobs = new MemoryBlobStore(objects);
    const { sha256 } = await putVerified(blobs, bytesOf('screenshot'), 'image/png');
    expect(await readVerified(blobs, sha256)).toEqual(bytesOf('screenshot'));
    objects.get(sha256)!.bytes[0] = 0;
    expect(await codeOf(readVerified(blobs, sha256))).toBe('evidence_integrity_failed');
    expect(await codeOf(readVerified(blobs, await sha256Hex('absent')))).toBe('not_found');
  });

  it('[STORE-003] callers cannot change a stored object through the bytes they passed in or got back', async () => {
    const blobs = new MemoryBlobStore();
    const bytes = bytesOf('immutable');
    const { sha256 } = await putVerified(blobs, bytes, 'text/plain');
    bytes[0] = 0;
    (await blobs.get(sha256))![1] = 0;
    expect(await readVerified(blobs, sha256)).toEqual(bytesOf('immutable'));
  });

  it('[STORE-002] keys must be lowercase SHA-256 hex digests of the content', async () => {
    expect(() => assertBlobKey('a'.repeat(64))).not.toThrow();
    for (const key of ['', 'A'.repeat(64), 'a'.repeat(63), '../' + 'a'.repeat(61)]) expect(() => assertBlobKey(key)).toThrow(YomoraiError);
    expect(await codeOf(assertBlobContent('a'.repeat(64), bytesOf('x')))).toBe('invalid_input');
  });
});
