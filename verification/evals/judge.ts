/**
 * The judge (VERIFY-012): scores text the gate does not decide (finding explanations, recommended actions,
 * visual descriptions) on a versioned rubric. Its model family must differ from the classifier's; scores
 * of output produced by its own family are advisory and gate nothing. A criterion is used only once the
 * judge's agreement with human labels reaches Cohen's kappa of at least 0.6, and must be calibrated again
 * after any change of rubric or judge.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelFamily } from '@yomorai/schemas';

export const JUDGE_DIR = fileURLToPath(new URL('./judge/', import.meta.url));
export const MIN_KAPPA = 0.6;

export interface Rubric {
  version: string;
  scale: number[];
  criteria: Record<string, string>;
}

export const loadRubric = (version = 'rubric-v1'): Rubric => JSON.parse(readFileSync(join(JUDGE_DIR, version + '.json'), 'utf8')) as Rubric;

export interface Label {
  item: string;
  rubric: string;
  criterion: string;
  score: number;
  labeller: string;
  labelledAt: string;
}

/** Human labels, from `judge/labels/*.jsonl`; none are shipped. */
export function loadLabels(dir = join(JUDGE_DIR, 'labels')): Label[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .sort()
    .flatMap((f) =>
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as Label),
    );
}

/** Cohen's kappa of two raters over the same items. */
export function cohensKappa(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) throw new Error('kappa needs two equally long, non-empty ratings');
  const categories = [...new Set([...a, ...b])];
  const n = a.length;
  const observed = a.filter((x, i) => x === b[i]).length / n;
  const expected = categories.reduce((sum, c) => sum + (a.filter((x) => x === c).length / n) * (b.filter((x) => x === c).length / n), 0);
  if (expected === 1) return observed === 1 ? 1 : 0;
  return (observed - expected) / (1 - expected);
}

export interface JudgeConfig {
  judgeModel: string;
  classifierModel: string;
  /** The model that wrote visual descriptions, if any. */
  describerModel?: string | null;
}

/** Same rule as configuration validation: refused for the classifier's family; advisory for the describer's. */
export function judgeAdmission(c: JudgeConfig): { ok: false; reason: string } | { ok: true; advisoryFor: string[] } {
  if (modelFamily(c.judgeModel) === modelFamily(c.classifierModel)) return { ok: false, reason: "the judge must not be of the classifier's model family (" + modelFamily(c.classifierModel) + ')' };
  return { ok: true, advisoryFor: c.describerModel && modelFamily(c.describerModel) === modelFamily(c.judgeModel) ? ['visualDescription'] : [] };
}

export interface Calibration {
  rubric: string;
  judge: string;
  status: 'uncalibrated' | 'calibrated' | 'below_threshold';
  criteria: Record<string, { kappa: number | null; items: number; usable: boolean }>;
  note: string;
}

/**
 * The calibration report: kappa per criterion between the judge's scores and the human consensus (items
 * on which every labeller gave the same score). Without labels every criterion is uncalibrated.
 */
export function calibrate(input: { rubric: Rubric; judge: string; labels: Label[]; judgeScores: { item: string; criterion: string; score: number }[] }): Calibration {
  const criteria: Calibration['criteria'] = {};
  for (const criterion of Object.keys(input.rubric.criteria)) {
    const human = new Map<string, number[]>();
    for (const l of input.labels) if (l.rubric === input.rubric.version && l.criterion === criterion) human.set(l.item, [...(human.get(l.item) ?? []), l.score]);
    const pairs: [number, number][] = [];
    for (const [item, scores] of human) {
      if (scores.length < 2 || new Set(scores).size !== 1) continue;
      const j = input.judgeScores.find((s) => s.item === item && s.criterion === criterion);
      if (j) pairs.push([scores[0]!, j.score]);
    }
    const kappa = pairs.length
      ? cohensKappa(
          pairs.map((p) => p[0]),
          pairs.map((p) => p[1]),
        )
      : null;
    criteria[criterion] = { kappa, items: pairs.length, usable: kappa !== null && kappa >= MIN_KAPPA };
  }
  const values = Object.values(criteria);
  const status = values.every((c) => c.kappa === null) ? 'uncalibrated' : values.every((c) => c.usable) ? 'calibrated' : 'below_threshold';
  return {
    rubric: input.rubric.version,
    judge: input.judge,
    status,
    criteria,
    note: status === 'uncalibrated' ? 'No human labels exist yet; no judge criterion may gate a threshold.' : 'Criteria below kappa ' + MIN_KAPPA + ' are not used.',
  };
}

/** A judge score as recorded: advisory scores never gate a threshold. */
export interface JudgeScore {
  item: string;
  criterion: string;
  score: number;
  advisory: boolean;
  reason: string | null;
  /** Whether the criterion is calibrated and the score is not advisory. */
  gates: boolean;
}

export function recordJudgeScore(input: { item: string; field: string; criterion: string; score: number; admission: { advisoryFor: string[] }; calibration: Calibration }): JudgeScore {
  const advisory = input.admission.advisoryFor.includes(input.field);
  const usable = input.calibration.criteria[input.criterion]?.usable === true;
  return { item: input.item, criterion: input.criterion, score: input.score, advisory, reason: advisory ? "judged output of the judge's own model family" : null, gates: usable && !advisory };
}
