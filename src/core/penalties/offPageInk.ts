// src/core/penalties/offPageInk.ts
//
// The FINITE-PAGE reader-model term (W3.1, user-approved form 2026-07-13): ink outside the page
// bounds is unreadable — a mark the reader cannot see is a data item withheld from the figure.
//
// This is also the term that closes the measured INFLATION ASYMPTOTE (PROGRESS 2026-07-13):
// every fidelity rung is scale-invariant and salience is monotone-increasing in scale, so before
// this term NOTHING in the objective preferred any scale — "grow forever" was a weakly-rewarded
// asymptote (certified maxima drifted 167k pu out it). With bounded pages the preferred scale
// becomes: fill the page, never exceed it.
//
//   offFrac_i = (1/S) · Σ_{t∈samples} [ 1 − inX(p_t)·inY(p_t) ],  p_t = start_i + t·(end_i−start_i)
//   inX(p)    = σ((p.x − (x0−m))/τ) · σ(((x1+m) − p.x)/τ)   (smooth membership; τ ABSOLUTE, page
//                units, same stance as σ_eq/θ; m = the grace margin — the transition sits OUTSIDE
//                the page so on-edge ink (a grounded baseline at y = 0) pays ~σ(m/τ) ≈ 2%, not 50%)
//   penalty   = mean_i offFrac_i ∈ [0, 1]
//
// Deliberately PER-SEGMENT, not ink-gated: parking a mark off-page hides an ITEM whether or not
// the segment has extent. Deliberately a PENALTY, not a salience gate: the deeper form
// (visibility-gated salience via each reading's measurement path — paths.ts already supplies the
// ink) is the registered future refinement, same weak→strong trajectory as coincidence.
//
// The page bounds live in config.pageBounds (the figureInit box by default — the page the figure
// is sampled onto; the UI viewport is a display convenience that EXPANDS to follow runaway
// figures and is deliberately NOT the scored page). When a second consumer appears (the salience
// form), bounds should migrate into the core Page type (frame.ts) next to its direction.

import type { Value } from '../autograd/engine';
import { add, mul, sigmoid, sub, val } from '../autograd/engine';
import { mean } from '../autograd/ops';
import { N_ITEMS } from '../../config';
import type { Figure } from '../figure';
import { segBase } from '../figure';
import type { Penalty, PenaltyContext } from './registry';

const sigmoidN = (x: number): number => 1 / (1 + Math.exp(-x));

export const offPageInk: Penalty = {
  name: 'offPageInk',
  weight: (cfg) => cfg.penalties.offPageInk,
  value(leaves: Value[], ctx: PenaltyContext): Value {
    const { x0, y0, x1, y1, margin, softness, samples } = ctx.cfg.pageBounds;
    const lx = x0 - margin;
    const hx = x1 + margin;
    const ly = y0 - margin;
    const hy = y1 + margin;
    const offs: Value[] = [];
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const sx = leaves[b]!;
      const sy = leaves[b + 1]!;
      const ex = leaves[b + 2]!;
      const ey = leaves[b + 3]!;
      const dx = sub(ex, sx);
      const dy = sub(ey, sy);
      for (let s = 0; s < samples; s++) {
        const t = samples === 1 ? 0.5 : s / (samples - 1);
        const px = add(sx, mul(val(t), dx));
        const py = add(sy, mul(val(t), dy));
        const inX = mul(
          sigmoid(mul(val(1 / softness), sub(px, val(lx)))),
          sigmoid(mul(val(1 / softness), sub(val(hx), px))),
        );
        const inY = mul(
          sigmoid(mul(val(1 / softness), sub(py, val(ly)))),
          sigmoid(mul(val(1 / softness), sub(val(hy), py))),
        );
        offs.push(sub(val(1), mul(inX, inY)));
      }
    }
    return mean(offs);
  },
  valueExact(figure: Figure, ctx: PenaltyContext): number {
    const { x0, y0, x1, y1, margin, softness, samples } = ctx.cfg.pageBounds;
    const lx = x0 - margin;
    const hx = x1 + margin;
    const ly = y0 - margin;
    const hy = y1 + margin;
    let total = 0;
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const sx = figure[b]!;
      const sy = figure[b + 1]!;
      const dx = figure[b + 2]! - sx;
      const dy = figure[b + 3]! - sy;
      for (let s = 0; s < samples; s++) {
        const t = samples === 1 ? 0.5 : s / (samples - 1);
        const px = sx + t * dx;
        const py = sy + t * dy;
        const inX = sigmoidN((px - lx) / softness) * sigmoidN((hx - px) / softness);
        const inY = sigmoidN((py - ly) / softness) * sigmoidN((hy - py) / softness);
        total += 1 - inX * inY;
      }
    }
    return total / (N_ITEMS * samples);
  },
};
