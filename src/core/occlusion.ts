// src/core/occlusion.ts
//
// ITEM VISIBILITY (the occlusion half of the reader-resolution gate; 2026-12-16).
//
// The salience gate asks of each READING whether its values spread enough for a reader to see a
// difference (Var/θ², pass/fail at θ). That is a question about numbers. It cannot see that a
// reader must first find each ITEM's mark before reading anything off it: a figure whose twelve
// segments all lie along one line, the short ones buried inside the long ones (the "collapsed"
// figure, Gabriel 2026-12-16), has readings that spread widely, so every reading passes the
// threshold, yet most of the items are invisible. The threshold could never catch it.
//
// This module measures, per item, how much of its own ink is not covered by any other item's ink,
// and turns that into a pass/fail visibility. Every carrier's salience is then scaled by the
// figure's mean item visibility V (score.ts): a reader can read a figure only as far as they can
// make out its items. V = 1 to float precision for any figure whose marks stand apart (bars a few
// stroke widths apart), so legible figures are untouched.
//
//   cover_j(p) = 1 / (1 + (d²_j(p)/w²)^k)          ink of item j covers point p (½ at one stroke
//                                                   width w; k sharpens it to pass/fail)
//   e_i        = mean over samples p of item i's own segment of Π_{j≠i} (1 − cover_j(p))
//                                                   (the fraction of item i's ink left exposed)
//   f_i        = e_iᵏ / (e_iᵏ + (1 − e_i)ᵏ)        (pass/fail at half exposed; the odds form
//                                                   ρᵏ/(1+ρᵏ), ρ = e/(1−e), of the salience gate)
//   l_i        = ρᵏ/(1+ρᵏ), ρ = e_i·L_i/θ_exp       (pass/fail on the exposed LENGTH: a long mark
//                                                   showing a good stretch of itself is found even
//                                                   when its base is shared — a fan's spokes)
//   v_i        = 1 − (1 − f_i)(1 − l_i)            (found by either test)
//   V          = mean_i v_i
//
// A point-like item (a dot) has all its samples at one place: it is visible unless another
// item's ink lies on it. A fan's spokes share their hub: each long spoke shows its outer stretch
// and is found by the length test; a short spoke buried in the hub is not. A short bar among long ones is visible however short, as long as it is
// not drawn on top of another bar (Gabriel 2026-12-15: small values must never lower the score).
//
// EXCHANGE BIT-EXACTNESS (a segment's endpoint swap must leave the score bit-identical): item i's
// samples use the barycentric MIRROR-PAIR pattern (paths.ts sampleGrid; one commutative add per
// pair), and d²_j uses the canonical midpoint±half-difference form with the bitwise-odd smooth
// clamp (paths.ts inkedFraction doc), so both a sampled segment's swap and a covering segment's
// swap vanish. The Π_j runs in fixed j order.

import { Value, add, backward, div, mul, pow, sqrt, sub, val } from './autograd/engine';
import { smoothAbsSq, smoothAbsSqN } from './autograd/ops';
import { N_ITEMS, config, type Config } from '../config';
import type { Figure } from './figure';
import { segBase, SEG } from './figure';
import { sampleGrid } from './measurements/paths';

export interface OcclusionSpec {
  on: boolean;
  /** w: one stroke width in page units (ink within ~w of another item's ink is covered). */
  strokeWidth: number;
  /** k: sharpness of both the cover kernel and the per-item pass/fail. */
  sharpness: number;
  /** Sample points along each item's own segment (endpoints included). */
  samples: number;
  /** θ (page units): a mark showing this much of itself uncovered is found, whatever fraction. */
  exposedLength: number;
}

/** The occlusion settings (config salience.occlusion); a config written before the field existed
 *  gets the defaults, never NaN. */
export const occlusionOf = (cfg: Config): OcclusionSpec => ({ ...config.salience.occlusion, ...(cfg.salience.occlusion ?? {}) });

/** Per-item exposed fraction e_i and visibility v_i, plus the figure's mean visibility V (exact). */
export function itemVisibilityExact(figure: Figure, cfg: Config): { exposed: number[]; visible: number[]; V: number } {
  const o = occlusionOf(cfg);
  if (!o.on) {
    const ones = new Array<number>(N_ITEMS).fill(1);
    return { exposed: ones, visible: ones.slice(), V: 1 };
  }
  return visibilityOf(canonicalOrientation(figure).fig, o, cfg);
}

/**
 * EXCHANGE BIT-EXACTNESS (the score must not depend on which end of a segment is stored first,
 * gradients included, to the last bit): V is computed on the figure with every segment put in a
 * CANONICAL orientation (start ≤ end lexicographically in (x, y)). The geometry is the same, so V
 * is the same function, and an endpoint swap now leaves every float operation identical. The
 * midpoint±half-difference form above already makes the VALUE invariant; the canonical order makes
 * the GRADIENT's accumulation order invariant too (summing the mirror pairs' contributions in the
 * other order moved some partials by an ulp).
 */
function canonicalOrientation(figure: ArrayLike<number>): { fig: Float64Array; flipped: boolean[] } {
  const fig = Float64Array.from(figure);
  const flipped: boolean[] = [];
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    const ax = fig[b + SEG.SX]!;
    const ay = fig[b + SEG.SY]!;
    const bx = fig[b + SEG.EX]!;
    const by = fig[b + SEG.EY]!;
    const flip = bx < ax || (bx === ax && by < ay);
    if (flip) {
      fig[b + SEG.SX] = bx;
      fig[b + SEG.SY] = by;
      fig[b + SEG.EX] = ax;
      fig[b + SEG.EY] = ay;
    }
    flipped.push(flip);
  }
  return { fig, flipped };
}

/** Differentiable V for the score's tape: ONE node over the 48 leaves whose value is the exact V
 *  and whose partials come from differentiating the same formulas on the canonically oriented
 *  figure (canonicalOrientation). Null when occlusion is off: the caller builds no nodes and the
 *  salience is untouched, bit for bit. */
export function itemVisibilityValue(leaves: Value[], cfg: Config): Value | null {
  const o = occlusionOf(cfg);
  if (!o.on) return null;
  const { fig, flipped } = canonicalOrientation(leaves.map((l) => l.data));
  const out = new Value(visibilityOf(fig, o, cfg).V, leaves, 'itemVisibility');
  out._backward = () => {
    if (out.grad === 0) return;
    const mini = Array.from(fig, (x) => val(x));
    backward(visibilityTape(mini, o, cfg));
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      // a flipped segment's stored start is the canonical end
      const map = flipped[i] ? [SEG.EX, SEG.EY, SEG.SX, SEG.SY] : [SEG.SX, SEG.SY, SEG.EX, SEG.EY];
      for (let k = 0; k < 4; k++) leaves[b + k]!.grad += out.grad * mini[b + map[k]!]!.grad;
    }
  };
  return out;
}

function visibilityOf(figure: ArrayLike<number>, o: OcclusionSpec, cfg: Config): { exposed: number[]; visible: number[]; V: number } {
  const tauEps = cfg.eps.length;
  const clampEpsSq = cfg.eps.absSmooth;
  const w2 = o.strokeWidth * o.strokeWidth;
  const k = o.sharpness;
  const sx = new Float64Array(N_ITEMS);
  const sy = new Float64Array(N_ITEMS);
  const ex = new Float64Array(N_ITEMS);
  const ey = new Float64Array(N_ITEMS);
  const mx = new Float64Array(N_ITEMS);
  const my = new Float64Array(N_ITEMS);
  const hx = new Float64Array(N_ITEMS);
  const hy = new Float64Array(N_ITEMS);
  const hSq = new Float64Array(N_ITEMS);
  for (let j = 0; j < N_ITEMS; j++) {
    const b = segBase(j);
    sx[j] = figure[b + SEG.SX]!;
    sy[j] = figure[b + SEG.SY]!;
    ex[j] = figure[b + SEG.EX]!;
    ey[j] = figure[b + SEG.EY]!;
    mx[j] = (sx[j]! + ex[j]!) / 2;
    my[j] = (sy[j]! + ey[j]!) / 2;
    const dx = ex[j]! - sx[j]!;
    const dy = ey[j]! - sy[j]!;
    hx[j] = dx / 2;
    hy[j] = dy / 2;
    hSq[j] = (dx * dx + dy * dy) / 4 + tauEps;
  }
  const exposedAt = (i: number, px: number, py: number): number => {
    let open = 1;
    for (let j = 0; j < N_ITEMS; j++) {
      if (j === i) continue;
      const tau = ((px - mx[j]!) * hx[j]! + (py - my[j]!) * hy[j]!) / hSq[j]!;
      const tauC = 0.5 * (smoothAbsSqN(tau + 1, clampEpsSq) - smoothAbsSqN(tau - 1, clampEpsSq));
      const ddx = px - (mx[j]! + tauC * hx[j]!);
      const ddy = py - (my[j]! + tauC * hy[j]!);
      const d2 = ddx * ddx + ddy * ddy;
      open *= 1 - 1 / (1 + Math.pow(d2 / w2, k)); // fixed j order
    }
    return open;
  };
  const ts = sampleGrid(o.samples);
  const half = Math.floor(o.samples / 2);
  const exposed: number[] = [];
  const visible: number[] = [];
  let sumV = 0;
  for (let i = 0; i < N_ITEMS; i++) {
    const at = (u: number, t: number): number => exposedAt(i, u * sx[i]! + t * ex[i]!, u * sy[i]! + t * ey[i]!);
    let tot = 0;
    for (let s = 0; s < half; s++) {
      const m = o.samples - 1 - s;
      tot += at(ts[m]!, ts[s]!) + at(ts[s]!, ts[m]!); // ONE commutative add per mirror pair
    }
    if (o.samples % 2 === 1) tot += at(ts[half]!, ts[half]!);
    const e = tot / o.samples;
    const ek = Math.pow(e, k);
    const vFrac = ek / (ek + Math.pow(1 - e, k));
    // exposed LENGTH e·L against θ: a long mark that shows a good stretch of itself is found
    const len = Math.sqrt(4 * (hSq[i]! - tauEps) + tauEps);
    const rk = Math.pow((e * len) / o.exposedLength, k);
    const vLen = rk / (1 + rk);
    const v = 1 - (1 - vFrac) * (1 - vLen);
    exposed.push(e);
    visible.push(v);
    sumV += v;
  }
  return { exposed, visible, V: sumV / N_ITEMS };
}

/** The same V built on its own small tape (same formulas, same accumulation order as the exact
 *  twin) — used only to differentiate V on the CANONICALLY oriented figure (below). */
function visibilityTape(leaves: Value[], o: OcclusionSpec, cfg: Config): Value {
  const tauEps = cfg.eps.length;
  const clampEpsSq = cfg.eps.absSmooth;
  const w2 = o.strokeWidth * o.strokeWidth;
  const k = o.sharpness;
  const Sy: Value[] = [];
  const Ey: Value[] = [];
  const Sx: Value[] = [];
  const Ex: Value[] = [];
  const M: [Value, Value][] = [];
  const H: [Value, Value][] = [];
  const HSq: Value[] = [];
  for (let j = 0; j < N_ITEMS; j++) {
    const b = segBase(j);
    const ax = leaves[b + SEG.SX]!;
    const ay = leaves[b + SEG.SY]!;
    const bx = leaves[b + SEG.EX]!;
    const by = leaves[b + SEG.EY]!;
    Sx.push(ax);
    Sy.push(ay);
    Ex.push(bx);
    Ey.push(by);
    M.push([div(add(ax, bx), val(2)), div(add(ay, by), val(2))]);
    const dx = sub(bx, ax);
    const dy = sub(by, ay);
    H.push([div(dx, val(2)), div(dy, val(2))]);
    HSq.push(add(div(add(mul(dx, dx), mul(dy, dy)), val(4)), val(tauEps)));
  }
  const exposedAt = (i: number, px: Value, py: Value): Value => {
    let open: Value | null = null;
    for (let j = 0; j < N_ITEMS; j++) {
      if (j === i) continue;
      const [hx, hy] = H[j]!;
      const rx = sub(px, M[j]![0]);
      const ry = sub(py, M[j]![1]);
      const tau = div(add(mul(rx, hx), mul(ry, hy)), HSq[j]!);
      const tauC = mul(val(0.5), sub(smoothAbsSq(add(tau, val(1)), clampEpsSq), smoothAbsSq(sub(tau, val(1)), clampEpsSq)));
      const ddx = sub(px, add(M[j]![0], mul(tauC, hx)));
      const ddy = sub(py, add(M[j]![1], mul(tauC, hy)));
      const d2 = add(mul(ddx, ddx), mul(ddy, ddy));
      const term = sub(val(1), div(val(1), add(val(1), pow(div(d2, val(w2)), k))));
      open = open === null ? term : mul(open, term); // fixed j order
    }
    return open!;
  };
  const ts = sampleGrid(o.samples);
  const half = Math.floor(o.samples / 2);
  let sumV: Value | null = null;
  for (let i = 0; i < N_ITEMS; i++) {
    const at = (u: number, t: number): Value =>
      exposedAt(i, add(mul(val(u), Sx[i]!), mul(val(t), Ex[i]!)), add(mul(val(u), Sy[i]!), mul(val(t), Ey[i]!)));
    let tot: Value | null = null;
    for (let s = 0; s < half; s++) {
      const m = o.samples - 1 - s;
      const pair = add(at(ts[m]!, ts[s]!), at(ts[s]!, ts[m]!));
      tot = tot === null ? pair : add(tot, pair);
    }
    if (o.samples % 2 === 1) {
      const mid = at(ts[half]!, ts[half]!);
      tot = tot === null ? mid : add(tot, mid);
    }
    const e = div(tot!, val(o.samples));
    const ek = pow(e, k);
    const vFrac = div(ek, add(ek, pow(sub(val(1), e), k)));
    const len = sqrt(add(mul(val(4), sub(HSq[i]!, val(tauEps))), val(tauEps)));
    const rk = pow(div(mul(e, len), val(o.exposedLength)), k);
    const vLen = div(rk, add(val(1), rk));
    const v = sub(val(1), mul(sub(val(1), vFrac), sub(val(1), vLen)));
    sumV = sumV === null ? v : add(sumV, v);
  }
  return div(sumV!, val(N_ITEMS));
}
