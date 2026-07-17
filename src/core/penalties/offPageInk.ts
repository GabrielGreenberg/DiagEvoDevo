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
//   offFrac_i = (1/S) · Σ_{t∈samples} [ 1 − inX(p_t)·inY(p_t) ],  p_t = u_t·A_i + t·B_i (barycentric)
//   inX(p)    = σ((p.x − (x0−m))/τ) · σ(((x1+m) − p.x)/τ)   (smooth membership; τ ABSOLUTE, page
//                units, same stance as σ_eq/θ; m = the grace margin — the transition sits OUTSIDE
//                the page so on-edge ink (a grounded baseline at y = 0) pays ~σ(m/τ) ≈ 2%, not 50%)
//   penalty   = mean_i offFrac_i ∈ [0, 1]
//
// EXCHANGE BIT-EXACTNESS (sorted census, 2026-07-16 — this term is a Breakdown leaf, so it falls
// under the bit-exact exchange-invariance criterion; semantics unchanged, still pure ink):
//   • samples are BARYCENTRIC, p = u·A + t·B, with the mirrored weight u_s = t_{S−1−s} INDEXED
//     explicitly from the precomputed grid (never 1−t: the old affine form A + t·(B−A) is not
//     float-commutative — e.g. sx=0.1, ex=0.3, t=0.25 gives 0.24999999999999997 one way and
//     0.25000000000000006 the other — and 1−t rounding is exact only while S−1 is a power of two);
//   • mirror-pairs accumulate per segment via ONE commutative add, off(t_k) + off(t_{S−1−k}),
//     plus the lone middle sample when S is odd. Under an endpoint swap A↔B the sample at s maps
//     bit-exactly onto the sample at S−1−s (u·B + t·A vs t·A + u·B: IEEE add is commutative),
//     so every pair-sum — and hence the whole term — is bit-identical. Both paths in lockstep.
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
import { add, div, mul, sigmoid, sub, val } from '../autograd/engine';
import { sum } from '../autograd/ops';
import { N_ITEMS } from '../../config';
import type { Figure } from '../figure';
import { segBase } from '../figure';
import type { Penalty, PenaltyContext } from './registry';

const sigmoidN = (x: number): number => 1 / (1 + Math.exp(-x));

/** The barycentric sample grid t_0..t_{S−1} (endpoints included). The mirrored weight of sample s
 *  is ts[S−1−s], INDEXED — never recomputed as 1−t (see the header's bit-exactness note). */
function sampleGrid(samples: number): number[] {
  const ts = new Array<number>(samples);
  for (let s = 0; s < samples; s++) ts[s] = samples === 1 ? 0.5 : s / (samples - 1);
  return ts;
}

export const offPageInk: Penalty = {
  name: 'offPageInk',
  weight: (cfg) => cfg.penalties.offPageInk,
  value(leaves: Value[], ctx: PenaltyContext): Value {
    const { x0, y0, x1, y1, margin, softness, samples } = ctx.cfg.pageBounds;
    const lx = x0 - margin;
    const hx = x1 + margin;
    const ly = y0 - margin;
    const hy = y1 + margin;
    const ts = sampleGrid(samples);
    // one "off" node for the barycentric sample u·A + t·B of segment (ax,ay)-(bx,by)
    const offAt = (u: number, t: number, ax: Value, ay: Value, bx: Value, by: Value): Value => {
      const px = add(mul(val(u), ax), mul(val(t), bx));
      const py = add(mul(val(u), ay), mul(val(t), by));
      const inX = mul(
        sigmoid(mul(val(1 / softness), sub(px, val(lx)))),
        sigmoid(mul(val(1 / softness), sub(val(hx), px))),
      );
      const inY = mul(
        sigmoid(mul(val(1 / softness), sub(py, val(ly)))),
        sigmoid(mul(val(1 / softness), sub(val(hy), py))),
      );
      return sub(val(1), mul(inX, inY));
    };
    // Mirror-pair accumulation (bit-exact under endpoint swap): Σ = Σ_k [off_k + off_{S−1−k}]
    // (+ the lone middle when S is odd), then divide by the TRUE sample count N·S.
    const nodes: Value[] = [];
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const ax = leaves[b]!;
      const ay = leaves[b + 1]!;
      const bx = leaves[b + 2]!;
      const by = leaves[b + 3]!;
      const half = Math.floor(samples / 2);
      for (let k = 0; k < half; k++) {
        const m = samples - 1 - k;
        const off1 = offAt(ts[m]!, ts[k]!, ax, ay, bx, by); // u_k = t_{S−1−k}
        const off2 = offAt(ts[k]!, ts[m]!, ax, ay, bx, by);
        nodes.push(add(off1, off2)); // ONE commutative add per mirror pair
      }
      if (samples % 2 === 1) {
        const mid = half; // t = u at the middle sample — individually exchange-symmetric
        nodes.push(offAt(ts[mid]!, ts[mid]!, ax, ay, bx, by));
      }
    }
    return div(sum(nodes), val(N_ITEMS * samples));
  },
  valueExact(figure: Figure, ctx: PenaltyContext): number {
    const { x0, y0, x1, y1, margin, softness, samples } = ctx.cfg.pageBounds;
    const lx = x0 - margin;
    const hx = x1 + margin;
    const ly = y0 - margin;
    const hy = y1 + margin;
    const ts = sampleGrid(samples);
    const offAt = (u: number, t: number, ax: number, ay: number, bx: number, by: number): number => {
      const px = u * ax + t * bx;
      const py = u * ay + t * by;
      const inX = sigmoidN((px - lx) / softness) * sigmoidN((hx - px) / softness);
      const inY = sigmoidN((py - ly) / softness) * sigmoidN((hy - py) / softness);
      return 1 - inX * inY;
    };
    let total = 0;
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const ax = figure[b]!;
      const ay = figure[b + 1]!;
      const bx = figure[b + 2]!;
      const by = figure[b + 3]!;
      const half = Math.floor(samples / 2);
      for (let k = 0; k < half; k++) {
        const m = samples - 1 - k;
        const off1 = offAt(ts[m]!, ts[k]!, ax, ay, bx, by);
        const off2 = offAt(ts[k]!, ts[m]!, ax, ay, bx, by);
        const pair = off1 + off2; // ONE commutative add per mirror pair
        total += pair;
      }
      if (samples % 2 === 1) {
        const mid = half;
        total += offAt(ts[mid]!, ts[mid]!, ax, ay, bx, by);
      }
    }
    return total / (N_ITEMS * samples);
  },
};
