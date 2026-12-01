/** Fakes and samples for tests. Not used by production code. */
import type { BlobStore, BrowserProvider, ExecutionRequest, ExecutionResult, MetadataStore } from '@yomorai/core';
import type { EvidenceItem, Scenario, ScenarioStep, StepOutcome, StepOutcomes, TestCandidate } from '@yomorai/schemas';
import { sha256Hex } from '@yomorai/security';

export const PREVIEW_URL = 'https://preview.example.com';

export function checkoutScenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 'sc-checkout',
    name: 'Checkout opens the confirmation dialog',
    route: '/checkout',
    viewport: 'desktop-1440',
    authProfile: null,
    sources: ['configured'],
    impact: 'configured',
    priority: 200,
    requires: ['seed-cart'],
    steps: [
      { action: 'navigate', path: '/checkout' },
      { action: 'type', target: { label: 'Email' }, text: 'ada@example.com', clear: true },
      { action: 'click', target: { role: 'button', name: 'Pay now' } },
      { action: 'assert', expect: { kind: 'visible', target: { testId: 'order-summary' } } },
      { action: 'checkpoint', name: 'paid' },
    ],
    removedInProduction: [],
    productionStopBefore: null,
    status: 'compared',
    notes: [],
    ...over,
  };
}

/** Outcomes in which every step succeeded, ending at `finalPath`. */
export function successfulOutcomes(steps: readonly ScenarioStep[], opts: { finalPath?: string; dialogFrom?: number; dialogOpenAtEnd?: boolean } = {}): StepOutcomes {
  const last = steps.length - 1;
  return {
    completed: true,
    stoppedBefore: null,
    steps: steps.map((s, i): StepOutcome => ({
      index: i,
      action: s.action,
      outcome: 'succeeded',
      url: PREVIEW_URL + (i === last ? (opts.finalPath ?? '/checkout/done') : '/checkout'),
      dialogOpen: opts.dialogFrom !== undefined && i >= opts.dialogFrom && (i < last || (opts.dialogOpenAtEnd ?? true)),
      durationMs: 12,
    })),
  };
}

export const EVIDENCE_INDEX: Record<string, string> = {
  'paid:screenshot': 'ev-shot-paid',
  'final:screenshot': 'ev-shot-final',
  'final:dom_snapshot': 'ev-dom-final',
  'final:ax_tree': 'ev-ax-final',
  'final:runtime_events': 'ev-runtime',
  'final:step_outcomes': 'ev-steps',
};

/** A browser that replays the steps it is given; `failAt` makes one step fail. */
export class FakeBrowser implements BrowserProvider {
  readonly name = 'fake-browser';
  readonly requests: ExecutionRequest[] = [];
  failAt: { index: number; outcome: StepOutcome['outcome']; message?: string } | null = null;
  throwError: Error | null = null;
  finalPath = '/checkout/done';
  dialogOpenAtEnd = false;

  async execute(request: ExecutionRequest): Promise<ExecutionResult> {
    this.requests.push(request);
    if (this.throwError) throw this.throwError;
    const fail = this.failAt;
    const scenarioSteps = request.scenario.steps;
    const steps: StepOutcome[] = scenarioSteps.map((s, i) => {
      const base = { index: i, action: s.action, url: request.baseUrl + this.finalPath, dialogOpen: this.dialogOpenAtEnd, durationMs: 5 };
      if (fail && i === fail.index) return { ...base, outcome: fail.outcome, ...(fail.message ? { message: fail.message } : {}) };
      if (fail && i > fail.index) return { ...base, outcome: 'not_run' as const };
      return { ...base, outcome: 'succeeded' as const };
    });
    return {
      executionId: request.executionId,
      environment: request.environment,
      scenarioId: request.scenario.id,
      browserProvider: this.name,
      browserVersion: '140.0.0.0',
      startedAt: '2026-11-30T10:00:00.000Z',
      endedAt: '2026-11-30T10:00:01.000Z',
      steps: { steps, completed: !fail, stoppedBefore: null },
      checkpoints: [],
      runtime: [],
      resources: { entries: [] },
      blocked: [],
      firstGuardedStep: null,
      authChallenge: null,
      browserSeconds: 1,
    };
  }

  async close(): Promise<void> {}
}

/** The slice of the metadata store and blob store the generator uses, in memory. */
export class FakeEvidence {
  readonly items = new Map<string, EvidenceItem>();
  readonly bytes = new Map<string, Uint8Array>();
  readonly saved: TestCandidate[] = [];

  readonly store: Pick<MetadataStore, 'getEvidence' | 'saveTestCandidates' | 'listTestCandidates'> = {
    getEvidence: async (id) => this.items.get(id) ?? null,
    saveTestCandidates: async (candidates) => {
      this.saved.push(...candidates);
    },
    listTestCandidates: async (filter) => this.saved.filter((c) => !filter.reviewId || c.reviewId === filter.reviewId),
  };

  readonly blobs: Pick<BlobStore, 'get'> = { get: async (sha256) => this.bytes.get(sha256) ?? null };

  /** Store step outcomes the way the engine does: an evidence row and a content-addressed blob. */
  async putStepOutcomes(id: string, reviewId: string, scenarioId: string, outcomes: StepOutcomes): Promise<void> {
    const data = new TextEncoder().encode(JSON.stringify(outcomes));
    const sha256 = await sha256Hex(data);
    this.bytes.set(sha256, data);
    this.items.set(id, {
      id,
      reviewId,
      kind: 'step_outcomes',
      sha256,
      bytes: data.byteLength,
      contentType: 'application/json',
      metadata: {
        repository: 'acme/shop',
        prNumber: 7,
        commitSha: 'b'.repeat(40),
        deploymentId: 'dep-1',
        environment: 'preview',
        route: '/checkout',
        viewport: 'desktop-1440',
        browserProvider: 'fake-browser',
        browserVersion: '140.0.0.0',
        timestamp: '2026-11-30T10:00:00.000Z',
        scenarioId,
        executionId: 'ex-0',
        checkpoint: 'final',
        pass: 1,
        attempt: 1,
      },
      expiresAt: null,
    });
  }
}
