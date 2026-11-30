import { describe, expect, it } from 'vitest';
import type { MetadataStore } from '@yomorai/core';
import { nodeSqliteDriver } from '../../adapters-node/src/storage/sqlite.ts';
import { MemoryBlobStore, putVerified, type MemoryBlobObject } from './blobs.ts';
import { exportReview, readTar, verifyExport, writeTar, type ExportManifest } from './export.ts';
import { SqlMetadataStore } from './metadata-store.ts';
import { bytesOf, sampleEvidence, sampleIntent, sampleReport, sampleReview, sampleScenario, T0_MS } from './testing.ts';

const json = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));

describe('tar', () => {
  it('[STORE-005] writes a POSIX ustar archive that reads back byte for byte', () => {
    const entries = [
      { path: 'manifest.json', bytes: bytesOf('{}') },
      { path: 'evidence/' + 'a'.repeat(64) + '.png', bytes: new Uint8Array(1500).fill(7) },
      { path: 'empty.json', bytes: new Uint8Array() },
      { path: 'exact.bin', bytes: new Uint8Array(512).fill(1) },
    ];
    const tar = writeTar(entries, 1_800_000_000);
    expect(tar.byteLength % 512).toBe(0);
    expect(tar.byteLength).toBe(512 * (2 + 4 + 1 + 2 + 2));
    expect(new TextDecoder().decode(tar.subarray(257, 262))).toBe('ustar');
    expect(new TextDecoder().decode(tar.subarray(124, 135))).toBe('00000000002');
    expect(readTar(tar)).toEqual(entries);
  });

  it('[STORE-005] a damaged header or a truncated archive is refused', () => {
    const tar = writeTar([{ path: 'a.txt', bytes: bytesOf('abc') }]);
    const damaged = tar.slice();
    damaged[0] = 0x62;
    expect(() => readTar(damaged)).toThrow(/damaged/);
    expect(() => readTar(tar.slice(0, 700))).toThrow(/truncated/);
  });
});

describe('exportReview', () => {
  const setup = async () => {
    const store = new SqlMetadataStore(nodeSqliteDriver(':memory:'), { clock: { now: () => T0_MS } });
    await store.migrate();
    await store.saveReview(sampleReview());
    return store;
  };

  it('[STORE-005] an unfinished review exports with a null report and an empty evidence list', async () => {
    const store = await setup();
    const tar = await exportReview({ store, blobs: new MemoryBlobStore(), reviewId: 'rev-1', now: T0_MS });
    const files = Object.fromEntries(readTar(tar).map((e) => [e.path, json(e.bytes)]));
    expect(files['report.json']).toBeNull();
    expect(files['intent.json']).toBeNull();
    expect(files['findings.json']).toEqual([]);
    expect(files['scenarios.json']).toEqual([]);
    expect((files['manifest.json'] as ExportManifest).files.map((f) => f.kind)).toEqual(['review', 'report', 'findings', 'intent', 'scenarios']);
    expect((await verifyExport(tar)).ok).toBe(true);
    // The same input gives the same archive.
    expect(await exportReview({ store, blobs: new MemoryBlobStore(), reviewId: 'rev-1', now: T0_MS })).toEqual(tar);
  });

  it('[STORE-005] intent and scenarios come from the report when the store cannot read them back', async () => {
    const full = await setup();
    await full.saveReport(sampleReport());
    const plain: MetadataStore = Object.create(full, { getIntent: { value: undefined }, listScenarios: { value: undefined } }) as MetadataStore;
    const files = Object.fromEntries(readTar(await exportReview({ store: plain, blobs: new MemoryBlobStore(), reviewId: 'rev-1' })).map((e) => [e.path, json(e.bytes)]));
    expect(files['intent.json']).toEqual(sampleIntent());
    expect(files['scenarios.json']).toEqual([sampleScenario()]);
  });

  it('[STORE-002] evidence that fails its integrity check is listed as missing, never exported as if it were intact', async () => {
    const store = await setup();
    const objects = new Map<string, MemoryBlobObject>();
    const blobs = new MemoryBlobStore(objects);
    const shot = await putVerified(blobs, bytesOf('screenshot'), 'image/png');
    await store.putEvidence(sampleEvidence({ sha256: shot.sha256, bytes: shot.bytes }));
    objects.get(shot.sha256)!.bytes = bytesOf('tampered!!');
    const tar = await exportReview({ store, blobs, reviewId: 'rev-1' });
    const verified = await verifyExport(tar);
    expect(verified.ok).toBe(true);
    expect(verified.manifest?.files.find((f) => f.evidenceId === 'ev-1')).toMatchObject({ missing: true, reason: 'evidence_integrity_failed' });
    expect(readTar(tar).some((e) => e.path.startsWith('evidence/'))).toBe(false);
  });

  it('[STORE-005] files added to or removed from an export are reported', async () => {
    const store = await setup();
    const entries = readTar(await exportReview({ store, blobs: new MemoryBlobStore(), reviewId: 'rev-1' }));
    const extra = await verifyExport(writeTar([...entries, { path: 'evidence/planted.png', bytes: bytesOf('x') }]));
    expect(extra.mismatches).toEqual([{ path: 'evidence/planted.png', reason: 'unlisted_file' }]);
    const removed = await verifyExport(writeTar(entries.filter((e) => e.path !== 'review.json')));
    expect(removed.mismatches).toEqual([expect.objectContaining({ path: 'review.json', reason: 'file_missing' })]);
    expect((await verifyExport(writeTar(entries.filter((e) => e.path !== 'manifest.json')))).mismatches[0]?.reason).toBe('manifest_missing');
    expect((await verifyExport(writeTar([{ path: 'manifest.json', bytes: bytesOf('[]') }]))).mismatches[0]?.reason).toBe('manifest_invalid');
  });
});
