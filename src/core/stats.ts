// src/core/stats.ts
//
// Small, dependency-free statistics used where the workbench draws conclusions from scores across
// datasets (core/systems/bins.ts): Student's t distribution through the regularized incomplete
// beta function (Numerical Recipes' continued fraction, Lentz's method).

/** ln Γ(x), Lanczos (g = 7, n = 9); accurate to ~1e-15 for x > 0. */
export function logGamma(x: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let a = c[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Continued fraction for the incomplete beta (modified Lentz). */
function betacf(a: number, b: number, x: number): number {
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}

/** The regularized incomplete beta I_x(a, b). */
export function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** P(T > t) for Student's t with df degrees of freedom (one-sided upper tail). */
export function tSurvival(t: number, df: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 0 : 1;
  const half = 0.5 * incBeta(df / (df + t * t), df / 2, 0.5);
  return t > 0 ? half : 1 - half;
}

/**
 * One-sided paired t-test of H0: mean(d) ≤ margin against H1: mean(d) > margin, for paired
 * differences d (same datasets, so dataset difficulty cancels). Returns the p-value; 1 when fewer
 * than 2 pairs; 0 or 1 when the differences do not vary (decided by the sign of mean − margin).
 */
export function pairedOneSidedP(d: readonly number[], margin = 0): number {
  const n = d.length;
  if (n < 2) return 1;
  const m = d.reduce((a, b) => a + b, 0) / n;
  const s = Math.sqrt(d.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  if (!(s > 0)) return m > margin ? 0 : 1;
  return tSurvival((m - margin) / (s / Math.sqrt(n)), n - 1);
}

/**
 * Holm's step-down procedure: which hypotheses are rejected at family-wise level alpha.
 * Returns a boolean per p-value (true = rejected).
 */
export function holmReject(ps: readonly number[], alpha: number): boolean[] {
  const idx = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const out = ps.map(() => false);
  const m = ps.length;
  for (let k = 0; k < m; k++) {
    if (idx[k]!.p > alpha / (m - k)) break;
    out[idx[k]!.i] = true;
  }
  return out;
}
