// src/core/fidelity/circular.ts
//
// READING AN ANGLE ON ITS CIRCLE (2026-12-13, Gabriel: "ok fix!"). An angle reading (a bearing, or
// the axial tilt θ_ax = the doubled angle) is reported by atan2 in (−π, π], but the quantity a
// reader sees lives on a circle: there is no cut. Any statistic that treats the atan2 value as a
// LINE (a variance, a pairwise order) inherits a fake ±π cliff. Found in the Database tab: a
// perfectly vertical bar has θ_ax = π exactly ON the cut, so bars drawn vertical to 1e-13 (the
// per-segment construction's residual) read alternately +π and −π — the salience gate saw the
// LOUDEST variation in the figure where the eye sees none, and the meaningless-variation penalty
// charged for it.
//
// The reader model: a set of angles is read from its WIDEST EMPTY ARC. A fan of directions has an
// obvious "outside" — the largest gap between neighbouring directions — and its order and spread
// are read from one edge of that gap to the other. So before any linear statistic, each item is
// shifted by 0 or 2π so that the widest gap falls on the ±π cut. This is the identity whenever the
// cut already sits in the widest gap (every figure whose angles do not straddle ±π), so ordinary
// figures are untouched, and a straddle (the seam's gap ≈ 0 against an empty half-circle) is closed.
//
// Consumer: the salience gate's variance (config angles.unwrapAtGap) — how much a reading VISIBLY
// varies. NOT the ordinal rung: where a fan's order starts is the reader's convention, and a
// gap-chosen start reorders spokes and dials (measured: jittered spokes then outscored their
// idealized system); a still-but-straddling carrier is silenced by its salience anyway. NOT the interval rung (Mardia circular–linear R² is
// already wrap-invariant and per-item 2π shifts leave it unchanged anyway) and NOT the ratio rung
// (|θ| from the reference direction has a true zero: shifting by 2π would change the magnitude it
// reads — its cut behaviour is the documented localized side flip in rungs.ts).
//
// Differentiability: the shifts are piecewise-CONSTANT in the figure (they change only when the
// widest gap jumps to another place — a genuine ambiguity of the reading), so the Value twin adds
// constants and gradients pass through untouched.

import { Value, val, add } from '../autograd/engine';

const TWO_PI = 2 * Math.PI;

/**
 * Per-item shifts (0 or 2π) moving the widest empty arc of the angles `c` onto the ±π cut, or
 * null when the cut already sits in a widest gap (ties keep the cut — the identity is preferred,
 * so a figure with no straddle is bit-for-bit unchanged).
 */
export function gapUnwrapShifts(c: ArrayLike<number>): Float64Array | null {
  const n = c.length;
  if (n < 2) return null;
  const s = Array.from(c).sort((a, b) => a - b);
  let best = s[0]! + TWO_PI - s[n - 1]!; // the gap across the cut
  let at = -1;
  for (let k = 0; k + 1 < n; k++) {
    const g = s[k + 1]! - s[k]!;
    if (g > best) {
      best = g;
      at = k;
    }
  }
  if (at < 0) return null;
  // the widest gap is (s[at], s[at+1]): every angle at or below its lower edge goes once around
  const edge = s[at]!;
  const shifts = new Float64Array(n);
  for (let i = 0; i < n; i++) if (c[i]! <= edge) shifts[i] = TWO_PI;
  return shifts;
}

/** The angles read from their widest gap (plain numbers). Returns `c` itself when unchanged. */
export function unwrapAtGapN(c: ArrayLike<number>): ArrayLike<number> {
  const sh = gapUnwrapShifts(c);
  if (!sh) return c;
  const out = new Float64Array(c.length);
  for (let i = 0; i < c.length; i++) out[i] = c[i]! + sh[i]!;
  return out;
}

/** Differentiable twin: the shifts are constants (decided on the forward values). Unshifted sets
 *  return `c` itself — no new nodes, so a figure that never straddles the cut keeps its tape (and
 *  its gradient) bit-for-bit; a straddling carrier adds one add + one constant per item. */
export function unwrapAtGapV(c: Value[]): Value[] {
  const sh = gapUnwrapShifts(c.map((x) => x.data));
  if (!sh) return c;
  return c.map((x, i) => add(x, val(sh[i]!)));
}
