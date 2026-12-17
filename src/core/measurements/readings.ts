// src/core/measurements/readings.ts
//
// The four readings (proj∥, proj⊥, magnitude, angle) as pure vector ops, for both the plain-number
// and the differentiable (Value) paths — SORTED CENSUS (CONCEPT §§3–5, 2026-07-16).
//
// The unoriented-ink principle: which stored point is "start" is a production convention the
// reader cannot see, so NO reading may consult the stored endpoint order. The parts are:
//   • lo/hi — POST-PROJECTION selectors: the reading is computed for BOTH stored endpoints through
//     the IDENTICAL code path, then smoothly sorted (smin/smax with the ε_sort tie width). They
//     are not points: lo·projPar = left x, lo·projPerp = lower y, lo·magnitude = near dist may
//     select different physical endpoints per channel — by design.
//   • midpoint — univocal (commutative average), exchange-invariant as it always was.
//   • displacement — differential, unsigned: |run| = sabs(Δ∥), |rise| = sabs(Δ⊥), length keeps
//     its √(Δx²+Δy²+ε) form, and the angle is the AXIAL tilt θ_ax = atan2(2·p·q, p²−q²)
//     (p = Δ∥, q = Δ⊥): the double-angle identity computed from second-moment components, which
//     is bit-exact under (p,q) ↦ (−p,−q). NEVER 2·atan2(q,p) — that differs by ±2π under
//     relabeling and breaks bit-exactness.
//
// BIT-EXACT exchange invariance is structural here: swapping a segment's stored endpoints
// exchanges the two per-endpoint scalars EXACTLY (identical formulas on negation-exact inputs),
// and smin/smax are IEEE-commutative in their arguments. Every consumer inherits the invariance.
//
// ε_sort (config.census.epsSort) is the reader tie-resolution width — a MODELING scale, not a
// numerical guard. sabs takes the width and squares it internally (smin/smax receive ε_sort²,
// the already-squared house convention of smoothAbsSq).

import { Value, val, add, sub, mul, div, neg, atan2, sqrt } from '../autograd/engine';
import { smoothMin, smoothMinN, smoothMax, smoothMaxN, sabs, sabsN } from '../autograd/ops';
import { config } from '../../config';
import type { Figure } from '../figure';
import { segBase, SEG } from '../figure';
import type { PositedFrame } from '../frame';
import { unit } from '../frame';
import type { Anchor, CrossPart, Part, Reading } from './types';
import { isCrossPart, selectChannelOf, sideOf } from './types';

// ── plain-number path ──────────────────────────────────────────────────────────

export interface Vec2 {
  x: number;
  y: number;
}

/** Internal endpoint selector — STORAGE vocabulary, never a census part. Both endpoints flow
 *  through the same formulas so an exchange swaps the outputs bit-exactly. */
type PointSel = 'p1' | 'p2' | 'midpoint';

function pointVector(f: Figure, i: number, sel: PointSel, anchor: Anchor, frame: PositedFrame): Vec2 {
  const b = segBase(i);
  const sx = f[b + SEG.SX]!;
  const sy = f[b + SEG.SY]!;
  const ex = f[b + SEG.EX]!;
  const ey = f[b + SEG.EY]!;
  let px: number;
  let py: number;
  if (sel === 'p1') {
    px = sx;
    py = sy;
  } else if (sel === 'p2') {
    px = ex;
    py = ey;
  } else {
    px = (sx + ex) / 2; // commutative — exchange-invariant
    py = (sy + ey) / 2;
  }
  if (anchor === 'frame') {
    px -= frame.origin[0];
    py -= frame.origin[1];
  }
  return { x: px, y: py };
}

/** The vector actually measured for line i — MIDPOINT/DISPLACEMENT parts only. The sorted parts
 *  (lo/hi) have no part-vector: they select AFTER projection (see readingScalar). Exposed for the
 *  radius-gate visWeights, whose surviving angle cells are exactly these two parts. */
export function partVector(f: Figure, i: number, anchor: Anchor, part: Part, frame: PositedFrame): Vec2 {
  if (part === 'displacement') {
    const b = segBase(i);
    return { x: f[b + SEG.EX]! - f[b + SEG.SX]!, y: f[b + SEG.EY]! - f[b + SEG.SY]! };
  }
  if (part === 'midpoint') return pointVector(f, i, 'midpoint', anchor, frame);
  throw new Error(`partVector: '${part}' is a post-projection selector, not a point — use readingScalar`);
}

/** Apply a reading to a part-vector, given a (normalized) anchor direction. Point-class channels
 *  only (the displacement's angle is AXIAL and handled in readingScalar). */
export function readScalar(v: Vec2, reading: Reading, dir: readonly [number, number]): number {
  const [u0, u1] = dir;
  const projPar = v.x * u0 + v.y * u1;
  if (reading === 'projPar') return projPar;
  const projPerp = v.x * -u1 + v.y * u0; // dot with perp(u) = (-u1, u0)
  if (reading === 'projPerp') return projPerp;
  // magnitude floored by eps.length: sqrt(x²+y²+ε) — never exactly 0, so the ratio rung's log stays
  // finite for a collapsed segment (no NaN poisoning the whole gradient). ε tiny ⇒ negligible.
  if (reading === 'magnitude') return Math.sqrt(v.x * v.x + v.y * v.y + config.eps.length);
  return Math.atan2(projPerp, projPar); // bearing relative to the anchor direction
}

/**
 * ONE cell's scalar for line i — the single extraction formula of the sorted census (the Value
 * twin readingScalarV is the same formula in lockstep). ε_sort = config.census.epsSort, unless
 * `epsSort` overrides it: the system solver DRAWS with 0 (the true min/max and |·|), so a system's
 * geometric claims hold of the ink itself — a grounded bar sits ON the axis, not 1/h above it to
 * cancel the reader's tie bias (config systems.solver.drawEpsSort).
 */
export function readingScalar(
  f: Figure,
  i: number,
  anchor: Anchor,
  part: Part,
  reading: Reading,
  dir: readonly [number, number],
  frame: PositedFrame,
  epsSort: number = config.census.epsSort,
): number {
  if (isCrossPart(part)) return crossScalar(f, i, anchor, part, reading, dir, frame, epsSort);
  if (part === 'lo' || part === 'hi') {
    // post-projection sort: BOTH endpoints through the identical channel, then smin/smax
    const a = readScalar(pointVector(f, i, 'p1', anchor, frame), reading, dir);
    const b = readScalar(pointVector(f, i, 'p2', anchor, frame), reading, dir);
    const epsSq = epsSort * epsSort;
    return part === 'lo' ? smoothMinN(a, b, epsSq) : smoothMaxN(a, b, epsSq);
  }
  if (part === 'midpoint') {
    return readScalar(pointVector(f, i, 'midpoint', anchor, frame), reading, dir);
  }
  // displacement — differential channels, unsigned/axial
  const b0 = segBase(i);
  const v: Vec2 = { x: f[b0 + SEG.EX]! - f[b0 + SEG.SX]!, y: f[b0 + SEG.EY]! - f[b0 + SEG.SY]! };
  if (reading === 'magnitude') return readScalar(v, 'magnitude', dir); // length — UNCHANGED form
  if (reading === 'angle') {
    // AXIAL tilt θ_ax = atan2(2·p·q, p²−q²) — double-angle identity from components, bit-exact
    // under (p,q) ↦ (−p,−q). NEVER 2·atan2(q,p) (±2π under relabeling).
    // SIGNED-ZERO CANONICALIZATION (+ 0): at an axis-aligned mark one of p,q is EXACTLY ±0 and
    // the product 2·p·q inherits the OTHER component's sign through the signed zero — atan2(±0,
    // negative) = ±π would leak the stored orientation at the branch-cut boundary. Adding +0.0 is
    // the IEEE identity everywhere except −0 ↦ +0: it pins the cut representative to +π
    // consistently (a canonicalization of the same real number, not a value change).
    const [u0, u1] = dir;
    const p = v.x * u0 + v.y * u1;
    const q = v.x * -u1 + v.y * u0;
    return Math.atan2(2 * p * q + 0, p * p - q * q);
  }
  // |run| / |rise| = sabs(Δ∥ / Δ⊥): order-free (sabs erases the exchange negation), ratio stamp
  // preserved (a difference has a true zero).
  return sabsN(readScalar(v, reading, dir), epsSort);
}

/**
 * A CROSS-SELECTED endpoint's reading (types.ts CrossPart): the endpoint picked by one projection
 * channel c (∥ for left/right, ⊥ for lower/upper), read in the other channel r, through the
 * soft-selection blend of paths.ts in its mandatory midpoint ± half-difference form:
 *     r_sel = (r₁+r₂)/2 + (r₁−r₂)·h,   h = ±(c₁−c₂) / (2·sabs(c₁−c₂, ε_sort))   (+ hi, − lo)
 * Away from a tie it is the selected endpoint's own coordinate; at a tie (a vertical mark has no
 * left end) it blends to the midpoint. Under an exchange r₁−r₂ and c₁−c₂ negate exactly and sabs
 * erases the sign, so the value is bit-identical. With ε_sort = 0 (the solver drawing the ink
 * exactly) the selection is hard, and an exact tie reads the midpoint.
 */
function crossScalar(
  f: Figure,
  i: number,
  anchor: Anchor,
  part: CrossPart,
  reading: Reading,
  dir: readonly [number, number],
  frame: PositedFrame,
  epsSort: number,
): number {
  const p1 = pointVector(f, i, 'p1', anchor, frame);
  const p2 = pointVector(f, i, 'p2', anchor, frame);
  const ch = selectChannelOf(part);
  const t = readScalar(p1, ch, dir) - readScalar(p2, ch, dir);
  const den = 2 * sabsN(t, epsSort);
  const h0 = den === 0 ? 0 : t / den;
  const h = sideOf(part) === 'hi' ? h0 : -h0;
  const r1 = readScalar(p1, reading, dir);
  const r2 = readScalar(p2, reading, dir);
  return (r1 + r2) / 2 + (r1 - r2) * h;
}

// ── differentiable (Value) path ─────────────────────────────────────────────────

export interface Vec2V {
  x: Value;
  y: Value;
}

function pointVectorV(
  leaves: Value[],
  i: number,
  sel: PointSel,
  anchor: Anchor,
  frame: PositedFrame,
): Vec2V {
  const b = segBase(i);
  const sx = leaves[b + SEG.SX]!;
  const sy = leaves[b + SEG.SY]!;
  const ex = leaves[b + SEG.EX]!;
  const ey = leaves[b + SEG.EY]!;
  let px: Value;
  let py: Value;
  if (sel === 'p1') {
    px = sx;
    py = sy;
  } else if (sel === 'p2') {
    px = ex;
    py = ey;
  } else {
    px = div(add(sx, ex), val(2));
    py = div(add(sy, ey), val(2));
  }
  if (anchor === 'frame') {
    px = sub(px, val(frame.origin[0]));
    py = sub(py, val(frame.origin[1]));
  }
  return { x: px, y: py };
}

/** Differentiable twin of partVector — MIDPOINT/DISPLACEMENT parts only (see partVector). */
export function partVectorV(
  leaves: Value[],
  i: number,
  anchor: Anchor,
  part: Part,
  frame: PositedFrame,
): Vec2V {
  if (part === 'displacement') {
    const b = segBase(i);
    return { x: sub(leaves[b + SEG.EX]!, leaves[b + SEG.SX]!), y: sub(leaves[b + SEG.EY]!, leaves[b + SEG.SY]!) };
  }
  if (part === 'midpoint') return pointVectorV(leaves, i, 'midpoint', anchor, frame);
  throw new Error(`partVectorV: '${part}' is a post-projection selector, not a point — use readingScalarV`);
}

export function readScalarV(v: Vec2V, reading: Reading, dir: readonly [number, number]): Value {
  const [u0, u1] = dir;
  const projPar = add(mul(v.x, val(u0)), mul(v.y, val(u1)));
  if (reading === 'projPar') return projPar;
  const projPerp = add(mul(v.x, val(-u1)), mul(v.y, val(u0)));
  if (reading === 'projPerp') return projPerp;
  // magnitude = sqrt(x²+y²+ε.length): the ε floor removes the zero-length singularity, so plain sqrt
  // is safe here (its derivative 1/(2√·) can never hit √0). Matches the plain path exactly.
  if (reading === 'magnitude') {
    const sq = add(add(mul(v.x, v.x), mul(v.y, v.y)), val(config.eps.length));
    return sqrt(sq);
  }
  return atan2(projPerp, projPar);
}

/** Differentiable twin of readingScalar — SAME formulas (lockstep rule). */
export function readingScalarV(
  leaves: Value[],
  i: number,
  anchor: Anchor,
  part: Part,
  reading: Reading,
  dir: readonly [number, number],
  frame: PositedFrame,
): Value {
  if (isCrossPart(part)) {
    // the cross-selected endpoint — SAME blend as crossScalar (lockstep rule)
    const p1 = pointVectorV(leaves, i, 'p1', anchor, frame);
    const p2 = pointVectorV(leaves, i, 'p2', anchor, frame);
    const ch = selectChannelOf(part);
    const t = sub(readScalarV(p1, ch, dir), readScalarV(p2, ch, dir));
    const h0 = div(t, mul(val(2), sabs(t, config.census.epsSort)));
    const h = sideOf(part) === 'hi' ? h0 : neg(h0);
    const r1 = readScalarV(p1, reading, dir);
    const r2 = readScalarV(p2, reading, dir);
    return add(div(add(r1, r2), val(2)), mul(sub(r1, r2), h));
  }
  if (part === 'lo' || part === 'hi') {
    const a = readScalarV(pointVectorV(leaves, i, 'p1', anchor, frame), reading, dir);
    const b = readScalarV(pointVectorV(leaves, i, 'p2', anchor, frame), reading, dir);
    const epsSq = config.census.epsSort * config.census.epsSort;
    return part === 'lo' ? smoothMin(a, b, epsSq) : smoothMax(a, b, epsSq);
  }
  if (part === 'midpoint') {
    return readScalarV(pointVectorV(leaves, i, 'midpoint', anchor, frame), reading, dir);
  }
  const b0 = segBase(i);
  const v: Vec2V = {
    x: sub(leaves[b0 + SEG.EX]!, leaves[b0 + SEG.SX]!),
    y: sub(leaves[b0 + SEG.EY]!, leaves[b0 + SEG.SY]!),
  };
  if (reading === 'magnitude') return readScalarV(v, 'magnitude', dir);
  if (reading === 'angle') {
    // axial tilt — SAME identity as the exact path: atan2(2·p·q + 0, p²−q²), including the
    // signed-zero canonicalization (+ val(0)): see readingScalar (lockstep rule).
    const [u0, u1] = dir;
    const p = add(mul(v.x, val(u0)), mul(v.y, val(u1)));
    const q = add(mul(v.x, val(-u1)), mul(v.y, val(u0)));
    const num = add(mul(val(2), mul(p, q)), val(0));
    const den = sub(mul(p, p), mul(q, q));
    return atan2(num, den);
  }
  return sabs(readScalarV(v, reading, dir), config.census.epsSort);
}

/** The normalized anchor direction for a measurement: page uses the page dir, frame the frame dir. */
export function anchorDir(
  anchor: Anchor,
  pageDirection: readonly [number, number],
  frameDirection: readonly [number, number],
): [number, number] {
  return unit(anchor === 'page' ? pageDirection : frameDirection);
}
