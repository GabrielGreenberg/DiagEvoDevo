// src/core/vision/run.ts
//
// RUNNING AND CHECKING STRATEGIES (stage 2). A run poses one query to one strategy on one key-case
// figure and checks the answer against the data, which only this file sees: the strategy gets the
// scene, the frame's value scale and n (strategies.ts, StrategyContext). A strategy is CORRECT on a
// system when it answers every query right on every dataset; its cost is the sum of its steps.
//
// Queries: Q1 asks about every month k = 1..n; Q2 asks about every month's sales Y (so the true
// answer is that month's rank).

import { config, N_ITEMS, type Config } from '../../config';
import type { DataSet } from '../data';
import type { Figure } from '../figure';
import type { KeyCase } from './keyCases';
import { Reader, ReaderError, type Step } from './reader';
import { buildScene, type Scene } from './scene';
import type { Query, QueryKind, Strategy, StrategyContext } from './strategies';

export interface Run {
  readonly strategy: string;
  readonly query: Query;
  readonly steps: readonly Step[];
  /** The sum of the steps' costs (NaN when the strategy failed to finish). */
  readonly cost: number;
  readonly answer?: number;
  readonly truth: number;
  readonly correct: boolean;
  /** Why the strategy could not finish (a ReaderError), if it did not. */
  readonly error?: string;
  readonly peaks: { readonly vm: number; readonly wm: number };
}

/** Every query of a kind on a dataset. */
export function queriesOf(kind: QueryKind, d: DataSet): Query[] {
  return Array.from({ length: N_ITEMS }, (_, i) => (kind === 'Q1' ? { kind: 'Q1' as const, k: i + 1 } : { kind: 'Q2' as const, Y: d.values[i]! }));
}

/** The true answer: Q1 the k-th month's sales, Q2 the rank of the month whose sales are Y. */
export function truthOf(q: Query, d: DataSet): number {
  if (q.kind === 'Q1') return d.values[q.k - 1]!;
  const i = Array.from(d.values).indexOf(q.Y);
  if (i < 0) throw new Error(`no month has sales ${q.Y}`);
  return i + 1;
}

export function isCorrect(q: Query, answer: number, d: DataSet, cfg: Config): boolean {
  const t = truthOf(q, d);
  if (q.kind === 'Q2') return answer === t;
  return Math.abs(answer - t) <= cfg.vision.check.valueTol * Math.max(...d.values);
}

export function contextOf(kc: KeyCase, d: DataSet, cfg: Config, scene: Scene): StrategyContext {
  return { scene, scale: kc.scale(d, cfg), origin: { x: cfg.frame.origin[0], y: cfg.frame.origin[1] }, n: N_ITEMS, cfg };
}

/** Run one strategy on one query. `scene` may be passed when it is already built for this figure. */
export function runStrategy(s: Strategy, kc: KeyCase, d: DataSet, q: Query, cfg: Config = config, pre?: { figure: Figure; scene: Scene }): Run {
  const figure = pre?.figure ?? kc.build(d, cfg);
  const scene = pre?.scene ?? buildScene(figure, cfg);
  const r = new Reader(cfg);
  const truth = truthOf(q, d);
  try {
    const answer = s.run(r, contextOf(kc, d, cfg, scene), q);
    return { strategy: s.id, query: q, steps: r.steps, cost: r.total(), answer, truth, correct: isCorrect(q, answer, d, cfg), peaks: r.peaks() };
  } catch (e) {
    if (!(e instanceof ReaderError)) throw e;
    return { strategy: s.id, query: q, steps: r.steps, cost: NaN, truth, correct: false, error: e.message, peaks: r.peaks() };
  }
}

export interface Summary {
  readonly runs: number;
  readonly correct: number;
  /** Mean and worst cost over the correct runs. */
  readonly mean: number;
  readonly worst: number;
  /** Distinct failure reasons, with how often each occurred. */
  readonly errors: readonly { readonly reason: string; readonly count: number }[];
}

/** Run a strategy on every query of its kind over the datasets. */
export function summarize(s: Strategy, kc: KeyCase, datasets: readonly DataSet[], cfg: Config = config): Summary {
  let runs = 0;
  let correct = 0;
  let sum = 0;
  let worst = 0;
  const errors = new Map<string, number>();
  for (const d of datasets) {
    const figure = kc.build(d, cfg);
    const scene = buildScene(figure, cfg);
    for (const q of queriesOf(s.query, d)) {
      const run = runStrategy(s, kc, d, q, cfg, { figure, scene });
      runs++;
      if (run.correct) {
        correct++;
        sum += run.cost;
        worst = Math.max(worst, run.cost);
      } else {
        const why = run.error ?? `wrong answer (${run.answer} for ${run.truth})`;
        errors.set(why, (errors.get(why) ?? 0) + 1);
      }
    }
  }
  return { runs, correct, mean: correct ? sum / correct : NaN, worst: correct ? worst : NaN, errors: [...errors].map(([reason, count]) => ({ reason, count })) };
}
