// src/core/penalties/spuriousness.ts
//
// DATA-INK penalty (CONCEPT.md §8, v2 semantics — repurposed from "overencoding" by the scoring-v2
// redesign): salient variation that carries NO data relation is fabricated structure the reader will
// try to decode. Per distinct carrier m:
//
//   ink_m = s_m · (1 − smoothmax_R q_m(R))          penalty = mean_m ink_m
//
// where s_m is the carrier's salience, q_m(R) its salience-gated cell for relation R, and smoothmax
// is the SAME mean-LSE used to aggregate relations (β = config.aggregation.beta; mean-form keeps
// smoothmax ≤ max ≤ 1, so every ink term is ≥ 0). A carrier that is quiet (s≈0) or that carries some
// relation well (max q ≈ 1) costs nothing; loud-but-meaningless variation is charged. This supplies
// the grounding / parallelism / quiet-unassigned-DOF pressure the audit found missing, without
// hard-coding any chart form.
//
// The per-carrier q values are COMPUTED IN score.ts and passed via PenaltyContext.cells /
// .cellsExact — the deepest correct layer: the penalty must see exactly the cells the reward saw,
// and must never recompute them. Standalone contexts without cells score 0.
//
// DERIVED readings (Carrier.derived, 2026-12-18 — Gabriel: fix the slope graph's end-x artifact
// "in a principled way"): each visible fact is charged ONCE. A derived reading is a function of
// other census readings (the cross-selected ends: of left/right x, lower/upper y and the tilt's
// sense), so its variation is already charged through them. Under config dataInk.derived =
// 'exempt' derived cells leave the mean entirely — numerator AND denominator — so switching a
// derived reading on can neither add a charge nor dilute anyone else's. 'charged' is the old rule.

import type { Value } from '../autograd/engine';
import { val, sub, mul } from '../autograd/engine';
import { mean } from '../autograd/ops';
import { lseMean, lseMeanN } from '../fidelity/ladder';
import type { Figure } from '../figure';
import type { Penalty, PenaltyContext, PenaltyPart } from './registry';

/** Each carrier's ink, s_m · (1 − smoothmax_R q_m(R)) — the parts the exact penalty averages. */
function inkParts(ctx: PenaltyContext): PenaltyPart[] {
  const cells = chargedCells(ctx.cellsExact, ctx);
  const beta = ctx.cfg.aggregation.beta;
  return cells.map((cell) => ({ id: cell.id, value: cell.salience * (1 - lseMeanN([...cell.q.values()], beta)) }));
}

/** The cells the data-ink mean runs over: every cell, minus derived ones under dataInk.derived = 'exempt'. */
export function chargedCells<C extends { readonly derived: boolean }>(cells: readonly C[] | undefined, ctx: PenaltyContext): readonly C[] {
  if (!cells) return [];
  return ctx.cfg.dataInk.derived === 'exempt' ? cells.filter((c) => !c.derived) : cells;
}

export const spuriousness: Penalty = {
  name: 'spuriousness',
  weight: (cfg) => cfg.penalties.spuriousness,
  value(_leaves: Value[], ctx: PenaltyContext): Value {
    const cells = chargedCells(ctx.cells, ctx);
    if (cells.length === 0) return val(0);
    const beta = ctx.cfg.aggregation.beta;
    const terms = cells.map((cell) =>
      mul(cell.salience, sub(val(1), lseMean([...cell.q.values()], beta))),
    );
    return mean(terms);
  },
  valueExact(_figure: Figure, ctx: PenaltyContext): number {
    const parts = inkParts(ctx);
    if (parts.length === 0) return 0;
    let s = 0;
    for (const p of parts) s += p.value;
    return s / parts.length;
  },
  partsExact: (_figure: Figure, ctx: PenaltyContext): PenaltyPart[] => inkParts(ctx),
};
