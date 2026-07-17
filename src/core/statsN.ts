// src/core/statsN.ts
//
// Plain-number statistics (the display / exact-metric path), mirroring the differentiable ops in
// core/autograd/ops.ts. Used by the ladder's exact forms and the penalties' exact values.

export function meanN(x: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i]!;
  return x.length ? s / x.length : 0;
}

export function varianceN(x: ArrayLike<number>): number {
  const m = meanN(x);
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const d = x[i]! - m;
    s += d * d;
  }
  return x.length ? s / x.length : 0;
}

// ── weighted moments (W3.2 radius gate) — exact twins of ops.wmean/wvariance/wcovariance ──
// Σw is ε-guarded so an all-invisible vector sends every moment smoothly to 0, never 0/0.

const W_EPS = 1e-12; // = ops.ts W_EPS: twins share the Σw+ε guard (eq-twins lockstep test)

export function wmeanN(x: ArrayLike<number>, w: ArrayLike<number>): number {
  let num = 0;
  let den = W_EPS;
  for (let i = 0; i < x.length; i++) {
    num += w[i]! * x[i]!;
    den += w[i]!;
  }
  return num / den;
}

export function wvarianceN(x: ArrayLike<number>, w: ArrayLike<number>): number {
  const m = wmeanN(x, w);
  let num = 0;
  let den = W_EPS;
  for (let i = 0; i < x.length; i++) {
    const d = x[i]! - m;
    num += w[i]! * d * d;
    den += w[i]!;
  }
  return num / den;
}

export function wcovarianceN(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  w: ArrayLike<number>,
): number {
  const ma = wmeanN(a, w);
  const mb = wmeanN(b, w);
  let num = 0;
  let den = W_EPS;
  for (let i = 0; i < a.length; i++) {
    num += w[i]! * (a[i]! - ma) * (b[i]! - mb);
    den += w[i]!;
  }
  return num / den;
}

/**
 * Circular variance 1 − R, R = √(C²+S²+eps)/√(n²+eps) ∈ [0,1]. Exactly 0 for a common orientation.
 * Normalizing by √(n²+eps) (not n) keeps R ≤ 1 so the value is always ≥ 0 — mirrors ops.circularVar.
 */
export function circularVarN(thetas: ArrayLike<number>, eps = 0): number {
  const n = thetas.length;
  if (n === 0) return 0;
  let C = 0;
  let S = 0;
  for (let i = 0; i < n; i++) {
    C += Math.cos(thetas[i]!);
    S += Math.sin(thetas[i]!);
  }
  const R = Math.sqrt(C * C + S * S + eps) / Math.sqrt(n * n + eps);
  return 1 - R;
}
