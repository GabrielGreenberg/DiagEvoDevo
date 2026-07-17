// src/core/autograd/ops.ts
//
// Derived vector reductions, composed entirely from the engine primitives so their gradients
// come for free. A 12-vector is a `Value[]`. These are the building blocks of the fidelity
// ladder and the penalties.
//
// Two subtleties the math-core design pass flagged, both encoded here:
//   • variance/covariance are built from a LIVE `Value` mean. Detaching the mean (treating it as
//     a constant) gives the right forward value but the WRONG gradient — the −μ cross-terms only
//     cancel because μ carries gradient. gradcheck on `variance` catches a detached mean.
//   • r² is built sqrt-free as cov²/((Var+ε)(Var+ε)); this keeps the sqrt' singularity off the
//     tape and, when the figure vector is constant (Var→0, cov→0), yields r²→0 (correct: a flat
//     figure has no interval structure) with a finite gradient.

import { Value, val, add, sub, mul, div, pow, log, sqrt, sin, cos, atan2 } from './engine';

// ── smooth selection family (sorted census, 2026-07-16) ─────────────────────────
// Relocated here from fidelity/ladder.ts (Principle I): the measurement layer consumes these for
// the sorted parts (smin/smax/sabs), and measurements must not import fidelity/. ladder.ts
// re-exports them so its existing call sites (fRatio, tauSym, paths.pathOverlap) are unchanged.
//
// TWO ε CONVENTIONS, both kept deliberately:
//   • smoothAbsSq(x, epsSq) — the house convention of the existing call sites: the ε is passed
//     ALREADY SQUARED under the sqrt (config.eps.absSmooth = 1e-12 ⇒ fold value 1e-6). This is
//     the exact formula ladder.smoothAbs always computed — bit-identical, do not perturb.
//   • sabs(x, eps) — the WIDTH-parameterized wrapper of the design note: sabs(t) = √(t² + ε²),
//     for callers whose ε is a modeling width (config.census.epsSort). sabs(t, ε) ≡
//     smoothAbsSq(t, ε·ε).
// BIT-EXACT EXCHANGE SYMMETRY (the sorted-census acceptance criterion rests on this): smin/smax
// are bit-identical under (a,b) ↦ (b,a) because IEEE a+b is commutative and (a−b)² = (b−a)²
// (negation is sign-exact, squaring erases it). Never replace these with Math.min/branches.

/** Smooth |x| = sqrt(x² + εsq), εsq ALREADY SQUARED (house convention — see block comment). */
export function smoothAbsSq(x: Value, epsSq: number): Value {
  return sqrt(add(mul(x, x), val(epsSq)));
}

/** Exact twin of smoothAbsSq (same formula, plain numbers — lockstep by design). */
export function smoothAbsSqN(x: number, epsSq: number): number {
  return Math.sqrt(x * x + epsSq);
}

/** sabs(t; ε) = √(t² + ε²) — the width-parameterized smooth |·| (design-note form; squares internally). */
export function sabs(x: Value, eps: number): Value {
  return smoothAbsSq(x, eps * eps);
}

/** Exact twin of sabs. */
export function sabsN(x: number, eps: number): number {
  return smoothAbsSqN(x, eps * eps);
}

/** Smooth min(a,b) = (a + b − smoothAbsSq(a−b, εsq))/2: differentiable everywhere (at a = b the
 *  crossing is rounded, biasing DOWN by at most √εsq/2). Bit-exact symmetric in (a,b). */
export function smoothMin(a: Value, b: Value, epsSq: number): Value {
  return div(sub(add(a, b), smoothAbsSq(sub(a, b), epsSq)), val(2));
}

/** Exact twin of smoothMin (same rounded-crossing formula, NOT Math.min — lockstep by design). */
export function smoothMinN(a: number, b: number, epsSq: number): number {
  const d = a - b;
  return (a + b - Math.sqrt(d * d + epsSq)) / 2;
}

/** Smooth max(a,b) = (a + b + smoothAbsSq(a−b, εsq))/2 (biases UP by ≤ √εsq/2 at ties).
 *  Bit-exact symmetric in (a,b) — the sorted census's `hi` selector. */
export function smoothMax(a: Value, b: Value, epsSq: number): Value {
  return div(add(add(a, b), smoothAbsSq(sub(a, b), epsSq)), val(2));
}

/** Exact twin of smoothMax (NOT Math.max — lockstep by design). */
export function smoothMaxN(a: number, b: number, epsSq: number): number {
  const d = a - b;
  return (a + b + Math.sqrt(d * d + epsSq)) / 2;
}

/** Σ xs (empty ⇒ 0). */
export function sum(xs: Value[]): Value {
  if (xs.length === 0) return val(0);
  let acc = xs[0]!;
  for (let i = 1; i < xs.length; i++) acc = add(acc, xs[i]!);
  return acc;
}

/** Arithmetic mean. The returned Value is live — its gradient flows into every element. */
export function mean(xs: Value[]): Value {
  if (xs.length === 0) return val(0);
  return div(sum(xs), val(xs.length));
}

/** Population variance Σ(xᵢ−μ)²/n, centered form (no catastrophic cancellation). */
export function variance(xs: Value[]): Value {
  const mu = mean(xs);
  const sqDevs = xs.map((x) => pow(sub(x, mu), 2));
  return mean(sqDevs);
}

/** Population covariance Σ(aᵢ−ā)(bᵢ−b̄)/n. */
export function covariance(a: Value[], b: Value[]): Value {
  const ma = mean(a);
  const mb = mean(b);
  const prods = a.map((ai, i) => mul(sub(ai, ma), sub(b[i]!, mb)));
  return mean(prods);
}

// ── weighted moments (W3.2 radius gate: per-item visibility weights on angle carriers) ──
// Same live-mean subtlety as above: μ_w carries gradient through BOTH the values and the weights.
// Normalization guards Σw with ε so an all-invisible vector (every wᵢ → 0) sends every moment —
// and everything downstream — smoothly to 0 instead of 0/0.

const W_EPS = 1e-12; // = statsN.ts W_EPS: twins share the Σw+ε guard (eq-twins lockstep test)

/** Weighted mean Σwx/(Σw+ε). */
export function wmean(xs: Value[], w: Value[]): Value {
  if (xs.length === 0) return val(0);
  const num = sum(xs.map((x, i) => mul(w[i]!, x)));
  return div(num, add(sum(w), val(W_EPS)));
}

/** Weighted population variance Σw(x−μ_w)²/(Σw+ε). */
export function wvariance(xs: Value[], w: Value[]): Value {
  const mu = wmean(xs, w);
  const num = sum(xs.map((x, i) => mul(w[i]!, pow(sub(x, mu), 2))));
  return div(num, add(sum(w), val(W_EPS)));
}

/** Weighted population covariance Σw(a−ā_w)(b−b̄_w)/(Σw+ε). */
export function wcovariance(a: Value[], b: Value[], w: Value[]): Value {
  const ma = wmean(a, w);
  const mb = wmean(b, w);
  const num = sum(a.map((ai, i) => mul(w[i]!, mul(sub(ai, ma), sub(b[i]!, mb)))));
  return div(num, add(sum(w), val(W_EPS)));
}

/**
 * Squared Pearson correlation r², built sqrt-free: cov² / ((Var(a)+ε)(Var(b)+ε)).
 * = 1 iff b = a·x + c (a>0) up to ε. This is the interval-rung fidelity F_int.
 */
export function r2(a: Value[], b: Value[], eps: number): Value {
  const cov = covariance(a, b);
  const va = variance(a);
  const vb = variance(b);
  const denom = mul(add(va, val(eps)), add(vb, val(eps)));
  return div(mul(cov, cov), denom);
}

/**
 * logLength = ½·log(dx² + dy²). The differentiable segment length.
 * Deliberately NOT log(sqrt(dx²+dy²)): the ½·log(sq) form keeps its only singularity in the
 * `log` (value → −∞ as length → 0, which is the intended repulsion of degenerate segments) and
 * gives gradient dx/(dx²+dy²), dy/(dx²+dy²) — which blows up in the LENGTHENING direction near
 * zero length, exactly the desired push away from a collapsed segment. No sqrt' ever enters.
 */
export function logLength(dx: Value, dy: Value): Value {
  const sq = add(mul(dx, dx), mul(dy, dy));
  return mul(val(0.5), log(sq));
}

/** Euclidean length √(dx²+dy²). For display / ratio carriers; prefer logLength on the tape. */
export function length2(dx: Value, dy: Value): Value {
  return sqrt(add(mul(dx, dx), mul(dy, dy)));
}

/** Circular mean of angles: atan2(Σsin, Σcos). Wrap-aware, gradient flows through atan2. */
export function circularMean(thetas: Value[]): Value {
  const C = sum(thetas.map((t) => cos(t)));
  const S = sum(thetas.map((t) => sin(t)));
  return atan2(S, C);
}

/**
 * Circular variance 1 − R, where R = √(C²+S²)/n is the mean resultant length ∈ [0,1].
 * = 0 for a common orientation (all angles equal), = 1 for uniform/antipodal spread.
 * The εcircular guard keeps √ finite at C=S=0; the common-orientation zero is exactly reachable.
 */
export function circularVar(thetas: Value[], eps: number): Value {
  const n = thetas.length;
  if (n === 0) return val(0);
  const C = sum(thetas.map((t) => cos(t)));
  const S = sum(thetas.map((t) => sin(t)));
  // Normalize by sqrt(n²+eps), not n: since |(C,S)| ≤ n (triangle inequality), R ≤ 1 ALWAYS, so the
  // term is exactly ≥ 0 and = 0 at a common orientation (C²+S²=n²). eps inside both radicands keeps
  // the gradient finite at the antipodal/uniform singularity (C=S=0) without inflating R above 1.
  const R = div(sqrt(add(add(mul(C, C), mul(S, S)), val(eps))), val(Math.sqrt(n * n + eps)));
  return sub(val(1), R);
}
