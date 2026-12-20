// src/core/penalties/surplus.ts
//
// SURPLUS — the per-reading half of the meaningless-variation definition (CONCEPT §8, 2026-12-20;
// Gabriel: "variation that's fixed by the data is never penalized; variation not fixed by the data
// is penalized; variation fixed by the data derivatively is not penalized").
//
// What the data LICENSE a reading to show. Each data relation has a canonical image at every level
// up to its own (measurement theory: the statements invariant under the relation's admissible
// transformations):
//   • ORDER image  κ = the items' ranks under the relation (label order; or the value ranking).
//                  Shown without addition only as EQUAL STEPS: under any monotone re-scoring of the
//                  data the ranks, and hence equal steps, are unchanged, while any other spacing is
//                  not (Kindlmann & Scheidegger's representation invariance; Stevens 1946).
//   • VALUE image  v itself (interval/ratio relations): shown as an affine function of v.
// A reading may show any licensed image up to its OWN freedom, scale and offset (c = a·κ + b), or
// be held still (the constant image). Whatever else it shows is surplus.
//
// How the reader sees surplus (choice 4, Gabriel 2026-12-19: "step to step"): as a relative
// difference, a WEBER fraction, the way readings are compared —
//   order image:  w² = Var(Δ) / (mean Δ² + ε²),  Δ = successive steps of c in κ's order
//                 (the steps' coefficient of variation; mixed-sign steps — order violations — and a
//                 near-flat reading drive it up, so a reading that does not follow κ is far from it);
//   value image:  w² = 1 − r²(c, v)  (the residual's share of the reading's spread);
//   constant:     the reading's own visibility s(c) (the ordinary reader gate on its spread).
// The surplus is visible through the same pass/fail odds gate as salience, at the just-noticeable
// Weber fraction w₀ (config dataInk.weber): g(w) = (w²/w₀²)ᵏ / (1 + (w²/w₀²)ᵏ).
//
//   charge(c) = s(c) · min_{licensed images κ} g(w_κ(c))            ∈ [0, s(c)]
//
// (the constant image's g is 1: a reading that follows no image pays its full visibility, exactly
// the old rule for a reading that carries nothing). The figure-level half — charge only the readings
// of the description that explains the figure best, so derived readings are never charged — is in
// penalties/descriptions.ts and penalties/spuriousness.ts.

import type { Value } from '../autograd/engine';
import { val, add, sub, mul, div } from '../autograd/engine';
import { r2, variance, mean } from '../autograd/ops';
import { varianceN, meanN } from '../statsN';
import { gateExact, gateValue } from '../score';
import type { Config } from '../../config';
import type { DataSet } from '../data';
import { dataRelations } from '../assignment';
import { ScaleType } from '../scale';

/** One licensed image of the data: an item ordering (order image) or a value vector (value image). */
export type Image =
  | { readonly kind: 'order'; readonly relation: string; /** item indices in κ's order */ readonly perm: readonly number[] }
  | { readonly kind: 'value'; readonly relation: string; readonly v: Float64Array };

/** Every licensed image of the data set: each relation's order image, plus the value image of every
 *  relation of interval level or above. Ranks are the relation's own (ties broken by index). */
export function licensedImages(data: DataSet): Image[] {
  const out: Image[] = [];
  for (const rel of dataRelations(data)) {
    const v = rel.datavec;
    const perm = Array.from({ length: v.length }, (_, i) => i).sort((a, b) => v[a]! - v[b]! || a - b);
    out.push({ kind: 'order', relation: rel.key, perm });
    if (rel.type !== ScaleType.Ordinal) out.push({ kind: 'value', relation: rel.key, v: Float64Array.from(v) });
  }
  return out;
}

/** The reading's squared Weber fraction from an image (exact). `eps` keeps a flat reading finite. */
export function weberSqExact(c: ArrayLike<number>, img: Image, eps: number): number {
  if (img.kind === 'value') {
    const r = r2N(c, img.v);
    return Math.max(0, 1 - r);
  }
  const p = img.perm;
  const steps = new Float64Array(p.length - 1);
  for (let j = 0; j + 1 < p.length; j++) steps[j] = c[p[j + 1]!]! - c[p[j]!]!;
  const m = meanN(steps);
  return varianceN(steps) / (m * m + eps * eps);
}

/** Differentiable twin of weberSqExact. */
export function weberSqValue(c: Value[], img: Image, eps: number, corrEps: number): Value {
  if (img.kind === 'value') {
    const v = Array.from(img.v, (x) => val(x));
    return sub(val(1), r2(c, v, corrEps));
  }
  const p = img.perm;
  const steps: Value[] = [];
  for (let j = 0; j + 1 < p.length; j++) steps.push(sub(c[p[j + 1]!]!, c[p[j]!]!));
  const m = mean(steps);
  return div(variance(steps), add(mul(m, m), val(eps * eps)));
}

/** The surplus gate at Weber fraction w (given w²): ½ at w = w₀, sharpness k (salience.sharpness). */
const gateSq = (wSq: number, cfg: Config, k: number): number => gateExact(wSq, cfg.dataInk.weber, k);

/** A reading's charge (exact): s · softmin over the licensed images of the surplus gate. */
export function chargeExact(c: ArrayLike<number>, salience: number, images: readonly Image[], eps: number, cfg: Config, k: number): number {
  if (images.length === 0) return salience;
  const g = images.map((img) => gateSq(weberSqExact(c, img, eps), cfg, k));
  return salience * Math.min(...g);
}

/** Differentiable twin of chargeExact. */
export function chargeValue(c: Value[], salience: Value, images: readonly Image[], eps: number, cfg: Config, k: number): Value {
  if (images.length === 0) return salience;
  const g = images.map((img) => gateValue(weberSqValue(c, img, eps, cfg.eps.corrVar), cfg.dataInk.weber, k));
  let bi = 0;
  for (let i = 1; i < g.length; i++) if (g[i]!.data < g[bi]!.data) bi = i;
  return mul(salience, g[bi]!);
}

/** r²(c, v), 0 when either is constant (exact). */
function r2N(c: ArrayLike<number>, v: ArrayLike<number>): number {
  const mc = meanN(c);
  const mv = meanN(v);
  let cov = 0;
  let vc = 0;
  let vv = 0;
  for (let i = 0; i < c.length; i++) {
    const a = c[i]! - mc;
    const b = v[i]! - mv;
    cov += a * b;
    vc += a * a;
    vv += b * b;
  }
  if (vc === 0 || vv === 0) return 0;
  return (cov * cov) / (vc * vv);
}
