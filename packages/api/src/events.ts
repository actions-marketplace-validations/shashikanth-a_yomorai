import type { Review, ReviewEvent } from '@yomorai/schemas';

/**
 * The events that describe how a review changed between two snapshots: one
 * `stage` event per stage whose record changed, then the review itself.
 * Hosts use this to publish live progress (DASH-003).
 */
export function reviewEvents(previous: Review | null, next: Review, at: string): ReviewEvent[] {
  if (previous && JSON.stringify(previous) === JSON.stringify(next)) return [];
  const events: ReviewEvent[] = [];
  for (const stage of next.stages) {
    const before = previous?.stages.find((s) => s.stage === stage.stage);
    if (before && before.status === stage.status && before.attempts === stage.attempts && before.errorCode === stage.errorCode) continue;
    if (!before && stage.status === 'pending') continue;
    events.push({ type: 'stage', reviewId: next.id, stage: stage.stage, status: stage.status, attempt: stage.attempts, at: stage.endedAt ?? stage.startedAt ?? at, errorCode: stage.errorCode });
  }
  events.push({ type: 'review', review: next });
  return events;
}

/** A small publish/subscribe hub keyed by review id. */
export class ReviewEventHub {
  private readonly listeners = new Map<string, Set<(event: ReviewEvent) => void>>();

  subscribe(reviewId: string, listener: (event: ReviewEvent) => void): () => void {
    const set = this.listeners.get(reviewId) ?? new Set();
    set.add(listener);
    this.listeners.set(reviewId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(reviewId);
    };
  }

  publish(reviewId: string, event: ReviewEvent): void {
    for (const listener of this.listeners.get(reviewId) ?? []) {
      try {
        listener(event);
      } catch {
        // A failing subscriber must not affect the others or the publisher.
      }
    }
  }

  /** Review ids that currently have at least one subscriber. */
  watched(): string[] {
    return [...this.listeners.keys()];
  }
}
