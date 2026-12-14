// src/core/pageFit.ts
//
// DIAGRAMS AS VECTOR GRAPHICS (2026-12-13, Gabriel: "why don't we treat diagrams as vector graphics
// — then all of this weirdness goes away", then "lets go for the rescale"). A vector drawing has no
// intrinsic size: zooming it changes nothing a reader can decode. But the score's reader model is
// ABSOLUTE — salience θ, σ_eq, the legibility floors and the page margins are page units — so a
// bigger drawing of the same system read as "more visible" and outscored a smaller one (the
// built-in bar chart, drawn to 95, beat the database's identical system drawn to 80).
//
// So the score first shows every figure at PAGE SIZE: it scales the figure uniformly about the
// frame origin (the true zero every ratio reading needs) by the largest factor λ that keeps all
// of its endpoints inside config.pageBounds, and scores that. Uniform scaling about the origin is
// then an exact symmetry of the whole objective; everything that is NOT a uniform scale about the
// origin — proportions inside the figure, aspect ratio, where the marks sit relative to the axes —
// still counts, and every absolute threshold keeps its meaning, now in units of a page-sized view.
//
//   r_i = (p_i − o) / (b⁺ − o)   if p_i > o,     (o − p_i) / (o − b⁻)   if p_i < o     (per axis)
//   λ   = 1 / max_i r_i                (1 when every endpoint sits on the origin: nothing to show)
//   p'  = o + λ · (p − o)
//
// Ink already beyond the page is pulled in (λ < 1), ink inside is pushed out (λ > 1): the off-page
// penalty no longer prices size, only what fitting cannot fix (none, for endpoints: a segment is
// convex, so its endpoints on the page put all of it on the page).
//
// Differentiability: max is piecewise linear, so the Value twin routes the gradient through the
// argmax coordinate (the subgradient), the house convention for hard selections decided on the
// forward values (cf. fidelity/circular.ts). config.scale.fitToPage = false scores the raw figure.

import { Value, val, add, sub, mul, div } from './autograd/engine';
import type { Config } from '../config';
import type { Figure } from './figure';
import type { PositedFrame } from './frame';

/** Per-coordinate reach toward the page edge on its side, r_i, and the axis of each coordinate
 *  (even = x, odd = y — the figure layout is [sx, sy, ex, ey] per segment). */
function reach(p: number, axis: 0 | 1, cfg: Config, frame: PositedFrame): number {
  const o = frame.origin[axis];
  const { x0, y0, x1, y1 } = cfg.pageBounds;
  const lo = axis === 0 ? x0 : y0;
  const hi = axis === 0 ? x1 : y1;
  if (p > o) return hi > o ? (p - o) / (hi - o) : Infinity;
  if (p < o) return lo < o ? (o - p) / (o - lo) : Infinity;
  return 0;
}

/** The fit factor λ and the coordinate that decides it (−1 when nothing is off the origin). */
export function fitFactor(f: ArrayLike<number>, cfg: Config, frame: PositedFrame): { lambda: number; at: number } {
  let m = 0;
  let at = -1;
  for (let i = 0; i < f.length; i++) {
    const r = reach(f[i]!, (i % 2) as 0 | 1, cfg, frame);
    if (r > m) {
      m = r;
      at = i;
    }
  }
  return at < 0 || !Number.isFinite(m) ? { lambda: 1, at: -1 } : { lambda: 1 / m, at };
}

/** The figure shown at page size (plain numbers). Returns `f` itself when the fit is off or λ = 1. */
export function fitToPage(f: Figure, cfg: Config, frame: PositedFrame): Figure {
  if (!cfg.scale.fitToPage) return f;
  const { lambda } = fitFactor(f, cfg, frame);
  if (lambda === 1) return f;
  const out = new Float64Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const o = frame.origin[i % 2]!;
    out[i] = o + lambda * (f[i]! - o);
  }
  return out;
}

/** Differentiable twin: λ = 1 / r_at, the argmax coordinate's reach as a Value. */
export function fitToPageV(leaves: Value[], cfg: Config, frame: PositedFrame): Value[] {
  if (!cfg.scale.fitToPage) return leaves;
  const { lambda, at } = fitFactor(
    leaves.map((l) => l.data),
    cfg,
    frame,
  );
  if (at < 0 || lambda === 1) return leaves;
  const axis = (at % 2) as 0 | 1;
  const o = frame.origin[axis];
  const { x0, y0, x1, y1 } = cfg.pageBounds;
  const p = leaves[at]!;
  const r =
    p.data > o
      ? div(sub(p, val(o)), val((axis === 0 ? x1 : y1) - o))
      : div(sub(val(o), p), val(o - (axis === 0 ? x0 : y0)));
  const lam = div(val(1), r);
  return leaves.map((l, i) => {
    const oi = frame.origin[i % 2]!;
    return add(val(oi), mul(lam, sub(l, val(oi))));
  });
}
