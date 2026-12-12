// src/core/systems/sweep.ts
//
// THE WEIGHT SWEEP (design doc §Census step 3; user framing 2026-12-05: "globally select various
// weight sets that have been learned for various ends"). It runs on the score database, not on
// fresh scoring: a system's total on a dataset is AFFINE in the linear weights,
//
//     total(s, d) = Σ_R relation_R(s, d) + Σ_k w_k · sign_k · raw_k(s, d)        (sign: + bonus, − penalty)
//
// so the margin of a TARGET system over a rival on a dataset is affine too:
//
//     margin(d, r)(w) = c(d, r) + Σ_k a_k(d, r) · w_k.
//
// Everything below is exact consequences of that:
//   • summarize — on how many datasets the target beats every rival, by how much, and where not;
//   • weightRanges — for each weight, holding the others, the EXACT interval over which the target
//     keeps every win it has now (each margin is a line in w_k, so each gives one bound);
//   • learnWeights — the SMALLEST change to the current weights under which the target beats every
//     rival on every dataset (a convex problem: a quadratic distance under linear constraints). It
//     answers "what would it take for this system to be the best?" — for bars under the Default,
//     often "nothing"; for another system, how far, and in which weights. (Maximizing the margin
//     instead is degenerate: margins grow with the weights, so it just turns every term to its
//     maximum and drowns faithfulness in style terms.)
// The target is any system ("bars win", "dots win", …): the end a weight set is learned for.

import type { Config } from '../../config';
import { linearWeights, structuralSignature, type LinearWeights, type RawTerms, type ScoreDbData } from './scoreDb';

export interface MarginRow {
  seed: number;
  rivalId: string;
  /** The margin with every LEARNED weight at 0 (relations + the weights not being learned). */
  c: number;
  /** Margin change per unit of each learned weight. */
  a: Record<string, number>;
}

const signOf = (k: string): number => (k.startsWith('pen:') ? -1 : 1);
const relSum = (t: RawTerms): number => Object.values(t.rel).reduce((s, v) => s + v, 0);

/**
 * Margin rows of `targetId` over every rival, on every seed where both are in the database under
 * cfg's structural setup. Weights in `keys` are the ones to learn; every other linear weight is
 * held at cfg's value and folded into c.
 */
export function marginRows(
  db: ScoreDbData,
  cfg: Config,
  targetId: string,
  rivalIds: readonly string[],
  seeds: readonly number[],
  keys: readonly string[],
): MarginRow[] {
  const t = db.setups[structuralSignature(cfg)];
  if (!t) return [];
  const w = linearWeights(cfg);
  const learn = new Set(keys);
  const rows: MarginRow[] = [];
  for (const seed of seeds) {
    const B = t.entries[targetId]?.[seed];
    if (!B) continue;
    for (const rid of rivalIds) {
      if (rid === targetId) continue;
      const R = t.entries[rid]?.[seed];
      if (!R) continue;
      let c = relSum(B) - relSum(R);
      const a: Record<string, number> = {};
      for (const k of new Set([...Object.keys(B.raw), ...Object.keys(R.raw)])) {
        const d = signOf(k) * ((B.raw[k] ?? 0) - (R.raw[k] ?? 0));
        if (learn.has(k)) a[k] = d;
        else c += (w[k] ?? 0) * d;
      }
      for (const k of keys) a[k] ??= 0;
      rows.push({ seed, rivalId: rid, c, a });
    }
  }
  return rows;
}

export const marginOf = (r: MarginRow, w: LinearWeights): number => {
  let m = r.c;
  for (const [k, v] of Object.entries(r.a)) m += v * (w[k] ?? 0);
  return m;
};

export interface SweepSummary {
  /** Datasets with at least one rival. */
  datasets: number;
  /** Datasets on which the target beats every rival. */
  wins: number;
  /** The smallest margin over all (dataset, rival) pairs, and who it is against. */
  minMargin: number;
  worstRivalId: string | null;
  /** Mean over datasets of the margin over the closest rival. */
  meanClosest: number;
  /** Per rival: on how many datasets the rival scores at least as high as the target. */
  lossesTo: Record<string, number>;
}

export function summarize(rows: readonly MarginRow[], w: LinearWeights): SweepSummary {
  const bySeed = new Map<number, number>();
  const lossesTo: Record<string, number> = {};
  let minMargin = Infinity;
  let worst: string | null = null;
  for (const r of rows) {
    const m = marginOf(r, w);
    bySeed.set(r.seed, Math.min(bySeed.get(r.seed) ?? Infinity, m));
    if (m <= 0) lossesTo[r.rivalId] = (lossesTo[r.rivalId] ?? 0) + 1;
    if (m < minMargin) {
      minMargin = m;
      worst = r.rivalId;
    }
  }
  const closest = [...bySeed.values()];
  return {
    datasets: closest.length,
    wins: closest.filter((m) => m > 0).length,
    minMargin: closest.length ? minMargin : 0,
    worstRivalId: worst,
    meanClosest: closest.length ? closest.reduce((a, b) => a + b, 0) / closest.length : 0,
    lossesTo,
  };
}

export type Bounds = Record<string, readonly [number, number]>;

/**
 * For each learned weight, holding the others at w: the interval (inside its bounds) over which
 * every margin that is positive now stays positive — the target keeps every win it has. Exact.
 */
export function weightRanges(rows: readonly MarginRow[], w: LinearWeights, bounds: Bounds): Record<string, { lo: number; hi: number }> {
  const out: Record<string, { lo: number; hi: number }> = {};
  for (const [k, [blo, bhi]] of Object.entries(bounds)) {
    let lo = blo;
    let hi = bhi;
    const wk = w[k] ?? 0;
    for (const r of rows) {
      const m = marginOf(r, w);
      if (m <= 0) continue;
      const a = r.a[k] ?? 0;
      // margin as a function of w_k: (m − a·wk) + a·x > 0
      if (a > 0) lo = Math.max(lo, wk - m / a);
      else if (a < 0) hi = Math.min(hi, wk - m / a);
    }
    out[k] = { lo, hi };
  }
  return out;
}

export interface LearnOptions {
  /** The target must beat every rival on every dataset by at least this (score units). */
  margin: number;
  /** Penalty weights of the continuation (increasing): each stage warm-starts the next. */
  stages: readonly number[];
  /** Projected-gradient steps per stage. */
  iterations: number;
}

/**
 * The SMALLEST change to `w0` (inside `bounds`, each weight measured against its bound width)
 * under which the target beats every rival on every dataset by `margin`:
 *     minimize Σ_k ((w_k − w0_k) / width_k)²   subject to   margin_i(w) ≥ margin  for all rows.
 * Solved as a convex penalty continuation — Σ ((w−w0)/width)² + μ Σ_i max(0, margin − margin_i(w))²
 * for increasing μ — by projected gradient descent with backtracking. Convex at every stage, so the
 * answer is the nearest feasible weights when they exist; when no weights in bounds make the target
 * win everywhere, it is the compromise with the least squared shortfall (summarize says where).
 * Already winning everywhere ⇒ w0 comes back unchanged.
 */
export function learnWeights(rows: readonly MarginRow[], w0: LinearWeights, bounds: Bounds, opts: LearnOptions): LinearWeights {
  const keys = Object.keys(bounds);
  if (!rows.length || !keys.length) return { ...w0 };
  const width = keys.map((k) => Math.max(1e-9, bounds[k]![1] - bounds[k]![0]));
  const clamp = (x: number[]): number[] => x.map((v, i) => Math.min(bounds[keys[i]!]![1], Math.max(bounds[keys[i]!]![0], v)));
  const start = clamp(keys.map((k) => w0[k] ?? 0));
  const eps = opts.margin;
  // A row met with the margin at EVERY point of the box never contributes to the penalty: drop it
  // (exact). With thousands of rivals in the database, almost every row is such a row.
  const binding = rows.filter((r) => keys.reduce((m, k) => m + Math.min((r.a[k] ?? 0) * bounds[k]![0], (r.a[k] ?? 0) * bounds[k]![1]), r.c) < eps);
  const A = binding.map((r) => keys.map((k) => r.a[k] ?? 0));
  const C = binding.map((r) => r.c);
  let x = start.slice();
  for (const mu of opts.stages) {
    const value = (y: number[]): { f: number; g: number[] } => {
      let f = 0;
      const g = keys.map(() => 0);
      for (let j = 0; j < keys.length; j++) {
        const d = (y[j]! - start[j]!) / width[j]!;
        f += d * d;
        g[j] = (2 * d) / width[j]!;
      }
      for (let i = 0; i < C.length; i++) {
        const short = eps - (C[i]! + A[i]!.reduce((s, a, j) => s + a * y[j]!, 0));
        if (short <= 0) continue;
        f += mu * short * short;
        for (let j = 0; j < keys.length; j++) g[j] = g[j]! - 2 * mu * short * A[i]![j]!;
      }
      return { f, g };
    };
    let cur = value(x);
    let step = 1e-3;
    for (let it = 0; it < opts.iterations; it++) {
      let moved = false;
      for (let tries = 0; tries < 40; tries++) {
        // steps scaled by each weight's range² (the metric of the objective)
        const y = clamp(x.map((v, j) => v - step * width[j]! * width[j]! * cur.g[j]!));
        const nxt = value(y);
        if (nxt.f < cur.f - 1e-15) {
          x = y;
          cur = nxt;
          step *= 1.5;
          moved = true;
          break;
        }
        step *= 0.5;
      }
      if (!moved) break;
    }
  }
  const out: LinearWeights = { ...w0 };
  keys.forEach((k, j) => (out[k] = x[j]!));
  return out;
}
