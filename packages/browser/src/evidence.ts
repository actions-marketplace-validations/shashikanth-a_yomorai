import type { BlobStore, CheckpointSink, ExecutionResult, IdGenerator, MetadataStore } from '@yomorai/core';
import { EvidenceItem, EvidenceMetadata, type EvidenceGap, type EvidenceKind } from '@yomorai/schemas';
import { sha256Hex, utf8, type Redactor } from '@yomorai/security';

/**
 * Turns what an execution captured into stored evidence (BROWSER-004,
 * BROWSER-005, STORE-002, STORE-003).
 *
 * Every item is written under the hash of its bytes with full provenance.
 * Metadata is validated before anything is stored, so an item without, say, a
 * deployment id never becomes evidence. Text evidence is redacted first:
 * secrets never enter the evidence store (AUTH-004).
 */

export interface ExecutionProvenance {
  reviewId: string;
  repository: string;
  prNumber: number;
  commitSha: string;
  deploymentId: string;
  route: string;
  viewport: string;
  /** 1, or 2 for the second production pass. */
  pass: number;
  attempt: number;
}

export interface PersistedExecution {
  items: EvidenceItem[];
  gaps: EvidenceGap[];
  /** Evidence id by `<checkpoint>:<kind>`, plus `:runtime_events`, `:resource_timing`, `:step_outcomes` for the execution. */
  index: Record<string, string>;
  bytes: number;
}

const JSON_TYPE = 'application/json';

interface WriterInput {
  provenance: ExecutionProvenance;
  blobs: BlobStore;
  store: Pick<MetadataStore, 'putEvidence'>;
  ids: IdGenerator;
  redactor: Redactor;
  expiresAt: (kind: EvidenceKind) => string | null;
}

/** Items written so far for one execution: by `persistExecution`, or streamed by a `CheckpointSink` first. */
export interface EvidenceWritten {
  items: EvidenceItem[];
  index: Record<string, string>;
  bytes: number;
}

type Who = { environment: ExecutionResult['environment']; scenarioId: string; executionId: string; browserProvider: string; browserVersion: string; timestamp: string };

function writer(input: WriterInput, written: EvidenceWritten) {
  const p = input.provenance;
  return async (who: Who, kind: EvidenceKind, checkpoint: string, data: Uint8Array, contentType: string, note?: string) => {
    // BROWSER-005: provenance is validated before the item exists.
    const metadata = EvidenceMetadata.parse({
      repository: p.repository,
      prNumber: p.prNumber,
      commitSha: p.commitSha,
      deploymentId: p.deploymentId,
      environment: who.environment,
      route: p.route,
      viewport: p.viewport,
      browserProvider: who.browserProvider,
      browserVersion: who.browserVersion,
      timestamp: who.timestamp,
      scenarioId: who.scenarioId,
      executionId: who.executionId,
      checkpoint,
      pass: p.pass,
      attempt: p.attempt,
    });
    const sha256 = await sha256Hex(data);
    const item = EvidenceItem.parse({
      id: input.ids.next('ev'),
      reviewId: p.reviewId,
      kind,
      sha256,
      bytes: data.byteLength,
      contentType,
      metadata,
      ...(note ? { note } : {}),
      expiresAt: input.expiresAt(kind),
    });
    await input.blobs.put(sha256, data, contentType);
    await input.store.putEvidence(item);
    written.items.push(item);
    written.index[checkpoint + ':' + kind] = item.id;
    written.bytes += data.byteLength;
  };
}

/**
 * BROWSER-015: a sink that stores each checkpoint's screenshot and DOM snapshot as the executor captures them,
 * with the same provenance, hashing and redaction as `persistExecution`, which then adds the rest. `written`
 * holds what was stored so far, also when the execution fails afterwards (its bytes are still metered).
 */
export function createEvidenceSink(input: WriterInput & { environment: ExecutionResult['environment']; scenarioId: string; executionId: string; now: () => string }): {
  sink: CheckpointSink;
  written: EvidenceWritten;
} {
  const written: EvidenceWritten = { items: [], index: {}, bytes: 0 };
  const put = writer(input, written);
  const sink: CheckpointSink = {
    async put(item) {
      const who: Who = {
        environment: input.environment,
        scenarioId: input.scenarioId,
        executionId: input.executionId,
        browserProvider: item.browserProvider,
        browserVersion: item.browserVersion,
        timestamp: input.now(),
      };
      if (item.kind === 'screenshot') await put(who, 'screenshot', item.checkpoint, item.data as Uint8Array, 'image/png', item.note);
      else await put(who, 'dom_snapshot', item.checkpoint, utf8(JSON.stringify(input.redactor.redactValue(item.data))), JSON_TYPE, item.note);
    },
  };
  return { sink, written };
}

export async function persistExecution(
  input: WriterInput & {
    result: ExecutionResult;
    /** BROWSER-015: what a sink already stored for this execution. */
    streamed?: EvidenceWritten;
  },
): Promise<PersistedExecution> {
  const { result } = input;
  const written: EvidenceWritten = input.streamed ?? { items: [], index: {}, bytes: 0 };
  const gaps: EvidenceGap[] = [];
  const write = writer(input, written);
  const who: Who = {
    environment: result.environment,
    scenarioId: result.scenarioId,
    executionId: result.executionId,
    browserProvider: result.browserProvider,
    browserVersion: result.browserVersion,
    timestamp: result.endedAt,
  };
  const put = (kind: EvidenceKind, checkpoint: string, data: Uint8Array, contentType: string, note?: string) => write(who, kind, checkpoint, data, contentType, note);
  const json = (value: unknown) => utf8(JSON.stringify(input.redactor.redactValue(value)));
  const gap = (kind: EvidenceKind, checkpoint: string, reason: string) => void gaps.push({ kind, environment: result.environment, scenarioId: result.scenarioId, checkpoint, reason });

  // BROWSER-013: a variance pass (the second production pass) captures screenshots and DOM snapshots only.
  const variance = result.capture === 'variance';
  for (const cp of result.checkpoints) {
    const reasons = new Map(cp.missing.map((m) => [m.kind, m.reason]));
    const streamed = new Set(cp.streamed ?? []);
    if (cp.screenshot) await put('screenshot', cp.name, cp.screenshot, 'image/png', cp.screenshotNote);
    else if (!streamed.has('screenshot')) gap('screenshot', cp.name, reasons.get('screenshot') ?? 'not captured');
    if (cp.dom) await put('dom_snapshot', cp.name, json(cp.dom), JSON_TYPE, cp.dom.truncated ? 'snapshot truncated at the node limit' : undefined);
    else if (!streamed.has('dom_snapshot')) gap('dom_snapshot', cp.name, reasons.get('dom_snapshot') ?? 'not captured');
    if (cp.axTree) await put('ax_tree', cp.name, json(cp.axTree), JSON_TYPE);
    else if (!variance) gap('ax_tree', cp.name, reasons.get('ax_tree') ?? 'not captured');
    if (cp.axe) await put('axe', cp.name, json(cp.axe), JSON_TYPE);
    // The audit runs only when accessibility is analysed; one that was not asked for is not missing (CLI-002).
    else if (reasons.has('axe')) gap('axe', cp.name, reasons.get('axe')!);
    if (cp.focusOrder) await put('focus_order', cp.name, json(cp.focusOrder), JSON_TYPE);
    else if (reasons.has('focus_order')) gap('focus_order', cp.name, reasons.get('focus_order')!);
  }
  if (result.checkpoints.length === 0) {
    for (const kind of variance ? (['screenshot', 'dom_snapshot'] as const) : (['screenshot', 'dom_snapshot', 'ax_tree'] as const))
      gap(kind, 'final', 'the scenario ended before any checkpoint was reached');
  }

  const last = result.checkpoints.at(-1)?.name ?? 'final';
  await put('runtime_events', last, json({ events: [...result.runtime, ...result.blocked] }), JSON_TYPE);
  if (!variance) await put('resource_timing', last, json(result.resources), JSON_TYPE);
  await put('step_outcomes', last, json(result.steps), JSON_TYPE);
  return { items: written.items, gaps, index: written.index, bytes: written.bytes };
}
