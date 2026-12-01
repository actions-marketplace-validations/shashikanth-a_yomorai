import { describe, expect, it } from 'vitest';
import type { MemoryEntry, Observation } from '@yomorai/schemas';
import { matchMemory, observationFingerprint } from './memory.ts';

const obs = (over: Partial<Observation> = {}): Observation => ({
  id: 'O-001',
  category: 'visual',
  kind: 'region_changed',
  summary: 'Carousel changed',
  route: '/',
  viewport: 'desktop-1440',
  scenarioId: 'sc-1',
  checkpoint: 'final',
  component: null,
  selector: null,
  region: { x: 104, y: 216, width: 600, height: 300 },
  facts: {},
  productionEvidence: ['ev_1'],
  previewEvidence: ['ev_2'],
  deterministicFailure: false,
  environmentalCause: null,
  severityHint: 'medium',
  completeness: 1,
  previewOnly: false,
  ...over,
});

describe('repository memory', () => {
  it('[CLASS-014] the fingerprint names what an observation is about, not its wording, and tolerates movement within its 16-pixel cell', async () => {
    const fp = await observationFingerprint(obs());
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(await observationFingerprint(obs({ summary: 'other words', region: { x: 106, y: 218, width: 602, height: 301 } }))).toBe(fp);
    expect(await observationFingerprint(obs({ region: { x: 400, y: 200, width: 600, height: 300 } }))).not.toBe(fp);
    expect(await observationFingerprint(obs({ checkpoint: 'after-open' }))).not.toBe(fp);
  });

  it('[CLASS-014] an active entry matches its route, viewport and fingerprint only, and never a deterministic failure', async () => {
    const o = obs();
    const entry: MemoryEntry = {
      id: 'mem-1',
      repository: 'acme/shop',
      kind: 'noise_mask',
      route: '/',
      viewport: 'desktop-1440',
      fingerprint: await observationFingerprint(o),
      description: 'carousel',
      createdBy: 'ana',
      createdAt: '2026-11-30T10:00:00.000Z',
      renewedBy: null,
      renewedAt: null,
      expiresAt: '2026-12-30T10:00:00.000Z',
      removedBy: null,
      removedAt: null,
      fromCandidate: null,
    };
    expect((await matchMemory([entry], [o])).get('O-001')).toEqual({ id: 'mem-1', createdBy: 'ana', expiresAt: '2026-12-30T10:00:00.000Z' });
    expect((await matchMemory([entry], [{ ...o, deterministicFailure: true }])).size).toBe(0);
    expect((await matchMemory([{ ...entry, viewport: 'mobile-390' }], [o])).size).toBe(0);
  });
});
