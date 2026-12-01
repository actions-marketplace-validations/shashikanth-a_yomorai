/**
 * The capture chapter's one timeline, shared by the scene, the caption rail,
 * the stills renderer and the tests. `p` is scroll progress through the pinned
 * section (0…1); every visual quantity is a continuous function of it.
 */
export const PHASES = [
  { key: 'pixels', from: 0, to: 0.16, at: 0.1 },
  { key: 'dom', from: 0.16, to: 0.33, at: 0.27 },
  { key: 'a11y', from: 0.33, to: 0.46, at: 0.41 },
  { key: 'perf', from: 0.46, to: 0.57, at: 0.53 },
  { key: 'disagree', from: 0.57, to: 1, at: 0.83 },
] as const;
export type PhaseKey = (typeof PHASES)[number]['key'];
export const phaseAt = (p: number) => PHASES.find((s) => p < s.to) ?? PHASES[PHASES.length - 1]!;
/** Progress through one phase, 0…1. */
export const within = (p: number, k: PhaseKey) => {
  const s = PHASES.find((x) => x.key === k)!;
  return Math.min(1, Math.max(0, (p - s.from) / (s.to - s.from)));
};
