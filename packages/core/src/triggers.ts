import type { RepoConfig } from '@yomorai/schemas';
import { matchesAnyGlob } from '@yomorai/security';

export interface TriggerInput {
  action: string;
  baseRef: string;
  isDraft: boolean;
  labels: string[];
  /** Paths changed by the pull request. Required when path filters are configured. */
  changedPaths?: string[];
}

export type TriggerDecision = { create: true } | { create: false; reason: 'event_not_enabled' | 'base_branch' | 'draft' | 'labels' | 'paths' | 'paths_unknown' };

/** LIFE-010: decide whether a pull-request event starts a review. */
export function evaluateTrigger(triggers: RepoConfig['triggers'], input: TriggerInput): TriggerDecision {
  if (!(triggers.events as string[]).includes(input.action)) return { create: false, reason: 'event_not_enabled' };
  if (triggers.baseBranches.length && !matchesAnyGlob(triggers.baseBranches, input.baseRef)) return { create: false, reason: 'base_branch' };
  if (input.isDraft && !triggers.includeDrafts) return { create: false, reason: 'draft' };
  if (triggers.labels.length && !triggers.labels.some((l) => input.labels.includes(l))) return { create: false, reason: 'labels' };
  if (triggers.paths.length) {
    // Without the changed paths the filter cannot be evaluated; refuse rather than guess.
    if (!input.changedPaths) return { create: false, reason: 'paths_unknown' };
    if (!input.changedPaths.some((p) => matchesAnyGlob(triggers.paths, p))) return { create: false, reason: 'paths' };
  }
  return { create: true };
}
