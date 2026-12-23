// src/core/penalties/spuriousness.ts
//
// MEANINGLESS VARIATION (the data-ink penalty, CONCEPT.md §8). Two definitions, config
// dataInk.definition:
//
// 'surplus' (2026-12-20, the default; Gabriel: "variation that's fixed by the data is never
// penalized; variation not fixed by the data is penalized; variation fixed by the data derivatively
// is not penalized"):
//
//   charge_m = s_m · min_κ g(w_κ(c_m))                     (penalties/surplus.ts)
//   penalty  = min_B [ (1/4) Σ_{m ∈ B} charge_m + (1 − fit_B) ]   (B over the DESCRIPTIONS, descriptions.ts;
//                                                                   fit_B: how well B separates this figure's DOF)
//
// A reading is charged only for what it shows beyond the data's licensed images (equal steps for an
// order, an affine image for values, or held still), seen as a Weber fraction. The figure is charged
// in the description — 4 readings that fix every segment — that explains it best: every other reading
// is a geometric function of those 4 and asserts no new fact, so derived variation is never charged,
// and the fixed denominator 4 means adding readings cannot dilute the charge. With no description
// among the active readings (readings switched off), every active reading is charged and averaged.
//
// 'perReading' (the rule before 2026-12-20): ink_m = s_m · (1 − smoothmax_R q_m(R)), averaged over
// the active readings (config dataInk.derived: 'exempt' leaves the derived end readings out of the
// mean). It charges a reading whose variation is forced by others (a bar top's distance from the
// origin), and misses surplus inside a reading that carries something (unevenly spaced bars).
//
// Both read the cells score.ts computed (PenaltyContext.cells / .cellsExact): the same vectors and
// saliences the reward saw, never re-extracted. Standalone contexts without cells score 0.
//
// PARTS (explanation): per reading, its share of the value — 'surplus': charge_m / 4 for the 4 readings of
// the best description, 0 for the rest; 'perReading': ink_m / n. They sum to the value.
//
// Both mins are HARD (min of continuous functions: the value is continuous; its gradient follows the
// chosen image and description, decided on the forward values). A soft min over ~200 descriptions
// averaged near-ties into the value (the slope graph paid 0.02 for descriptions it does not need).

import type { Value } from '../autograd/engine';
import { val, sub, mul, add } from '../autograd/engine';
import { mean } from '../autograd/ops';
import { lseMean, lseMeanN } from '../fidelity/ladder';
import type { Figure } from '../figure';
import type { CellQExact, CellQValue, Penalty, PenaltyContext, PenaltyPart } from './registry';
import { sharpnessOf } from '../score';
import { chargeExact, chargeValue, licensedImages } from './surplus';
import { descriptionsOf, fitAt } from './descriptions';

/** The cells the per-reading mean runs over: every cell, minus derived ones under dataInk.derived = 'exempt'. */
export function chargedCells<C extends { readonly derived: boolean }>(cells: readonly C[] | undefined, ctx: PenaltyContext): readonly C[] {
  if (!cells) return [];
  return ctx.cfg.dataInk.derived === 'exempt' ? cells.filter((c) => !c.derived) : cells;
}

const isSurplus = (ctx: PenaltyContext): boolean => (ctx.cfg.dataInk.definition ?? 'surplus') === 'surplus';

// ── 'surplus' ───────────────────────────────────────────────────────────────────────────────────

/** Every cell's charge (exact). */
export function chargesExact(cells: readonly CellQExact[], ctx: PenaltyContext): number[] {
  const images = licensedImages(ctx.data);
  const k = sharpnessOf(ctx.cfg);
  return cells.map((c) => chargeExact(c.line, c.salience, images, c.floor, ctx.cfg, k));
}

/** The figure's best description, as indices into `cells`, and its misfit 1 − fit (null when the
 *  active readings have no description). A description's cost is its mean charge plus its misfit
 *  at the figure (descriptions.fitAt): a description that does not separate the figure's degrees of
 *  freedom pays up to 1 — more than any charge — and the cost is continuous as the figure moves.
 *  Candidates are tried cheapest charge first and the search stops once no remaining one can win
 *  (cost ≥ mean charge), so only a few fits are computed. Ties keep the fixed enumeration order. */
function bestDescription(
  figure: Figure,
  cells: readonly { carrier: CellQExact['carrier'] }[],
  charge: ArrayLike<number>,
  ctx: PenaltyContext,
): { d: readonly number[]; misfit: number } | null {
  const cars = cells.map((c) => c.carrier);
  const all = descriptionsOf(cars, ctx.frame, ctx.page, ctx.cfg);
  if (all.length === 0) return null;
  const mc = all.map((d) => (charge[d[0]!]! + charge[d[1]!]! + charge[d[2]!]! + charge[d[3]!]!) / 4);
  const order = all.map((_, j) => j).sort((a, b) => mc[a]! - mc[b]! || a - b);
  const fit = fitAt(figure, cars, ctx.frame, ctx.page, ctx.cfg);
  let best: { d: readonly number[]; misfit: number } | null = null;
  let bestCost = Infinity;
  for (const j of order) {
    if (mc[j]! >= bestCost) break;
    const misfit = 1 - fit(all[j]!);
    if (mc[j]! + misfit < bestCost) {
      bestCost = mc[j]! + misfit;
      best = { d: all[j]!, misfit };
    }
  }
  return best;
}

/** The 'surplus' value, its parts and the description it was charged in (exact). */
export function surplusExact(
  figure: Figure,
  cells: readonly CellQExact[],
  ctx: PenaltyContext,
): { value: number; parts: PenaltyPart[]; best: readonly number[] | null; misfit: number } {
  if (cells.length === 0) return { value: 0, parts: [], best: null, misfit: 0 };
  const charge = chargesExact(cells, ctx);
  const b = bestDescription(figure, cells, charge, ctx);
  if (b === null) {
    const n = cells.length;
    return { value: charge.reduce((a, x) => a + x, 0) / n, parts: cells.map((c, i) => ({ id: c.id, value: charge[i]! / n })), best: null, misfit: 0 };
  }
  const best = b.d;
  const inBest = new Set(best);
  const parts = cells.map((c, i) => ({ id: c.id, value: inBest.has(i) ? charge[i]! / 4 : 0 }));
  // a misfit (the best description only partly separates the figure) is reported as its own part
  if (b.misfit > 0) parts.push({ id: 'description misfit', value: b.misfit });
  return { value: (charge[best[0]!]! + charge[best[1]!]! + charge[best[2]!]! + charge[best[3]!]!) / 4 + b.misfit, parts, best, misfit: b.misfit };
}

/** Differentiable twin of surplusExact's value: the best description is chosen on the forward values
 *  (as the circular unwrap chooses its cut), and the charge flows through its four readings. */
function surplusValue(leaves: Value[], cells: readonly CellQValue[], ctx: PenaltyContext): Value {
  if (cells.length === 0) return val(0);
  const images = licensedImages(ctx.data);
  const k = sharpnessOf(ctx.cfg);
  const charge = cells.map((c) => chargeValue(c.line, c.salience, images, c.floor, ctx.cfg, k));
  const b = bestDescription(Float64Array.from(leaves, (l) => l.data), cells, charge.map((c) => c.data), ctx);
  if (b === null) return mean(charge);
  const d = b.d;
  // the misfit is decided on the forward values (a constant on the tape)
  return add(mul(val(0.25), add(add(charge[d[0]!]!, charge[d[1]!]!), add(charge[d[2]!]!, charge[d[3]!]!))), val(b.misfit));
}

// ── 'perReading' (before 2026-12-20) ─────────────────────────────────────────────────────────

/** Each carrier's ink, s_m · (1 − smoothmax_R q_m(R)). */
function inks(ctx: PenaltyContext): { id: string; ink: number }[] {
  const beta = ctx.cfg.aggregation.beta;
  return chargedCells(ctx.cellsExact, ctx).map((cell) => ({ id: cell.id, ink: cell.salience * (1 - lseMeanN([...cell.q.values()], beta)) }));
}

/** Each carrier's share of the mean, ink_m / n. */
function inkParts(ctx: PenaltyContext): PenaltyPart[] {
  const all = inks(ctx);
  return all.map((p) => ({ id: p.id, value: p.ink / all.length }));
}

export const spuriousness: Penalty = {
  name: 'spuriousness',
  weight: (cfg) => cfg.penalties.spuriousness,
  value(leaves: Value[], ctx: PenaltyContext): Value {
    if (isSurplus(ctx)) return surplusValue(leaves, ctx.cells ?? [], ctx);
    const cells = chargedCells(ctx.cells, ctx);
    if (cells.length === 0) return val(0);
    const beta = ctx.cfg.aggregation.beta;
    const terms = cells.map((cell) =>
      mul(cell.salience, sub(val(1), lseMean([...cell.q.values()], beta))),
    );
    return mean(terms);
  },
  valueExact(figure: Figure, ctx: PenaltyContext): number {
    if (isSurplus(ctx)) return surplusExact(figure, ctx.cellsExact ?? [], ctx).value;
    // the historical arithmetic (Σ ink, then ÷ n), bit for bit
    const all = inks(ctx);
    if (all.length === 0) return 0;
    let s = 0;
    for (const p of all) s += p.ink;
    return s / all.length;
  },
  partsExact: (figure: Figure, ctx: PenaltyContext): PenaltyPart[] =>
    isSurplus(ctx) ? surplusExact(figure, ctx.cellsExact ?? [], ctx).parts : inkParts(ctx),
};
