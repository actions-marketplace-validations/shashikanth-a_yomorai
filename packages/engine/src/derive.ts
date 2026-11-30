import { prioritise } from '@yomorai/scenarios';
import type { RepoConfig, Scenario } from '@yomorai/schemas';

export type DerivationLimits = Pick<RepoConfig['budgets']['limits'], 'maxScenarios' | 'maxDerivedPerRoute'>;

/**
 * Which derived scenarios run (SCEN-005, SCEN-007, SCEN-010), decided the same way wherever the work
 * runs: in one process, or across Workflow batch steps.
 *
 * Derived scenarios come from the first visit, in plan order, of each route and viewport, at most
 * `maxDerivedPerRoute` per visit. They fill the room the plan leaves under `maxScenarios`; planned
 * scenarios are never displaced. When every visit's derived scenarios fit whatever the pages show, all
 * of them run and each may start as soon as its visit's preview has finished. Otherwise they compete by
 * priority once every visit has been seen, so the choice never depends on completion order.
 */
export function derivationPlan(planned: Scenario[], limits: DerivationLimits): { visits: Map<string, string>; room: number; fitsAlways: boolean } {
  const visits = new Map<string, string>();
  for (const s of planned) if (s.steps.length === 1 && !visits.has(s.route + '|' + s.viewport)) visits.set(s.route + '|' + s.viewport, s.id);
  const room = Math.max(0, limits.maxScenarios - planned.length);
  return { visits, room, fitsAlways: visits.size * limits.maxDerivedPerRoute <= room };
}

/** The derived scenarios to run, and those left out by the scenario limit, from what each visit found (keyed by visit id). */
export function chooseDerived(planned: Scenario[], found: Record<string, Scenario[]>, limits: DerivationLimits): { run: Scenario[]; omitted: Scenario[] } {
  const { room, fitsAlways } = derivationPlan(planned, limits);
  const candidates = planned.flatMap((s) => found[s.id] ?? []);
  if (fitsAlways) return { run: candidates, omitted: [] };
  const chosen = prioritise(candidates, room);
  return { run: chosen.scenarios, omitted: chosen.omitted };
}
