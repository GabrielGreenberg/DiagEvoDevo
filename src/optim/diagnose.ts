// src/optim/diagnose.ts
//
// W1 diagnostics (optimizer-improvement plan, 2026-07-12): tools that CLASSIFY what a frozen
// endpoint actually is, before either the score or the search is redesigned. The live session's
// plateau detector (converge.ts) is a stopping HEURISTIC — it cannot distinguish a flat valley
// from a slow finishing drift, and it never checks first-order conditions. These tools certify:
//
//   • classifyStationarity — ‖∇S‖ + the full Hessian spectrum at a point, in ASCENT semantics
//     (the score is maximized): 'non-stationary' (the optimizer was stopped, not stuck),
//     'saddle' (stationary with positive-curvature escape directions), or 'maximum' (a genuine
//     local optimum up to the score's exact invariances — overall scale and horizontal
//     translation/spacing, CONCEPT §9 — which appear as FLAT eigenvalues).
//   • quench — Adam at the FINAL objective (anneal off) under a far stricter plateau than the
//     live session's: the "polish" reference that the W2 two-phase optimizer will formalize.
//   • lineProbe — the exact score along the straight interpolation A→B (the 1-D loss-surface
//     probe of Goodfellow, Vinyals & Saxe 2015): monotone ⇒ the endpoint was frozen prematurely;
//     a dip ⇒ a genuine inter-basin barrier that no descent path crosses.
//
// The numerics (fdHessian, jacobiEigenvalues, classifyStationarity, lineProbe) are PURE — generic
// over a GradFn/ScoreFn — so their invariants are testable analytically (diagnose.test.ts);
// scoreGradFn/scoreExactFn bind them to the real objective. At 48 parameters a dense Hessian is
// 96 gradient evaluations and a full Jacobi spectrum is microseconds: certification is cheap.

import { config, N_PARAMS, type Config } from '../config';
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { cloneFigure } from '../core/figure';
import { frameFromConfig, pageFromConfig } from '../core/frame';
import { gradScore } from '../core/gradient';
import { scoreExact } from '../core/score';
import { adamStep, initAdam } from './gd';
import { initConvergence, pushScore } from './converge';

export type GradFn = (theta: Float64Array) => Float64Array;
export type ScoreFn = (theta: Float64Array) => number;

/** The FINAL objective: the session config with annealing disabled (T = cfg.T, the annealed-to
 *  temperature). Endpoints must be judged against the objective they were converging TO. */
export function finalCfg(cfg: Config = config): Config {
  if (!cfg.anneal?.enabled) return cfg;
  return { ...cfg, anneal: { ...cfg.anneal, enabled: false } };
}

/** ∇S of the SMOOTH (surrogate) objective at the final temperature — the field the optimizer
 *  actually follows, which is what stationarity is a statement about. */
export function scoreGradFn(data: DataSet, cfg: Config = config): GradFn {
  const fc = finalCfg(cfg);
  const frame = frameFromConfig(fc);
  const page = pageFromConfig(fc);
  return (theta) => gradScore(theta, data, fc, frame, page).grad;
}

/** The smooth-objective score itself (same tape as scoreGradFn), for probes of the optimized
 *  landscape. */
export function scoreSmoothFn(data: DataSet, cfg: Config = config): ScoreFn {
  const fc = finalCfg(cfg);
  const frame = frameFromConfig(fc);
  const page = pageFromConfig(fc);
  return (theta) => gradScore(theta, data, fc, frame, page).score;
}

/** The exact display score (scoreExact total), for reporting quench gains in panel units. */
export function scoreExactFn(data: DataSet, cfg: Config = config): ScoreFn {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  return (theta) => scoreExact(theta, data, cfg, frame, page).total;
}

// ── FD Hessian of an exact gradient ────────────────────────────────────────────

/**
 * Dense symmetric Hessian by CENTRAL differences of `gradFn` (one differencing of an exact
 * autograd gradient — not two of a score): H[i][j] ≈ (∇_j S(θ+h·e_i) − ∇_j S(θ−h·e_i)) / 2h,
 * then symmetrized (H+Hᵀ)/2 to kill the FD asymmetry. 2n gradient calls.
 */
export function fdHessian(gradFn: GradFn, theta: Float64Array, h: number): Float64Array[] {
  const n = theta.length;
  const H: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));
  const probe = Float64Array.from(theta);
  for (let i = 0; i < n; i++) {
    probe[i] = theta[i]! + h;
    const gp = gradFn(probe);
    probe[i] = theta[i]! - h;
    const gm = gradFn(probe);
    probe[i] = theta[i]!;
    for (let j = 0; j < n; j++) H[i]![j] = (gp[j]! - gm[j]!) / (2 * h);
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const s = 0.5 * (H[i]![j]! + H[j]![i]!);
      H[i]![j] = s;
      H[j]![i] = s;
    }
  }
  return H;
}

// ── Jacobi eigenvalues (symmetric, dense — 48×48 is toy scale, no deps) ────────

/** Full eigenvalue spectrum of a symmetric matrix by cyclic Jacobi rotations, ascending. */
export function jacobiEigenvalues(Hin: Float64Array[], maxSweeps = 100, tol = 1e-13): Float64Array {
  const n = Hin.length;
  const A = Hin.map((row) => Float64Array.from(row));
  const off = (): number => {
    let s = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) s += A[i]![j]! * A[i]![j]!;
    return Math.sqrt(s);
  };
  let scale = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) scale = Math.max(scale, Math.abs(A[i]![j]!));
  const stop = tol * Math.max(scale, 1e-300);
  for (let sweep = 0; sweep < maxSweeps && off() > stop; sweep++) {
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p]![q]!;
        if (Math.abs(apq) <= stop / (n * n)) continue;
        const app = A[p]![p]!;
        const aqq = A[q]![q]!;
        const theta = (aqq - app) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k]![p]!;
          const akq = A[k]![q]!;
          A[k]![p] = c * akp - s * akq;
          A[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p]![k]!;
          const aqk = A[q]![k]!;
          A[p]![k] = c * apk - s * aqk;
          A[q]![k] = s * apk + c * aqk;
        }
      }
    }
  }
  const eig = new Float64Array(n);
  for (let i = 0; i < n; i++) eig[i] = A[i]![i]!;
  return eig.sort();
}

// ── Stationarity classification (ascent semantics) ─────────────────────────────

export type StationarityVerdict = 'non-stationary' | 'saddle' | 'maximum';

export interface StationarityReport {
  verdict: StationarityVerdict;
  gradNorm2: number;
  gradNormInf: number;
  /** Ascending eigenvalues of the Hessian (empty when verdict is 'non-stationary'). */
  eigenvalues: Float64Array;
  /** λ > +tol: ESCAPE directions (the score still rises along them — ascent semantics). */
  nEscape: number;
  /** |λ| ≤ tol: flat directions — the score's exact invariances live here (CONCEPT §9). */
  nFlat: number;
  /** λ < −tol: properly curved (locally maximal) directions. */
  nCurved: number;
}

export interface StationarityOpts {
  hFD?: number;
  gradTol?: number;
  eigZeroRelTol?: number;
}

/**
 * Classify a point of an ASCENDED objective. 'non-stationary': ‖∇‖∞ > gradTol — the point is not
 * an optimum of any kind; the search stopped, it did not converge. Otherwise the spectrum decides:
 * any eigenvalue above +tol is an escape direction ('saddle'); none ⇒ 'maximum' (up to flat
 * invariance directions, counted separately, never held against the point).
 */
export function classifyStationarity(
  gradFn: GradFn,
  theta: Float64Array,
  opts: StationarityOpts = {},
): StationarityReport {
  const d = config.diagnose;
  const hFD = opts.hFD ?? d.hFD;
  const gradTol = opts.gradTol ?? d.gradTol;
  const eigZeroRelTol = opts.eigZeroRelTol ?? d.eigZeroRelTol;

  const g = gradFn(theta);
  let n2 = 0;
  let ninf = 0;
  for (let i = 0; i < g.length; i++) {
    n2 += g[i]! * g[i]!;
    ninf = Math.max(ninf, Math.abs(g[i]!));
  }
  n2 = Math.sqrt(n2);
  if (ninf > gradTol) {
    return {
      verdict: 'non-stationary',
      gradNorm2: n2,
      gradNormInf: ninf,
      eigenvalues: new Float64Array(0),
      nEscape: 0,
      nFlat: 0,
      nCurved: 0,
    };
  }

  const eig = jacobiEigenvalues(fdHessian(gradFn, theta, hFD));
  let absMax = 0;
  for (const l of eig) absMax = Math.max(absMax, Math.abs(l));
  const tol = eigZeroRelTol * Math.max(absMax, 1e-300);
  let nEscape = 0;
  let nFlat = 0;
  let nCurved = 0;
  for (const l of eig) {
    if (l > tol) nEscape++;
    else if (l < -tol) nCurved++;
    else nFlat++;
  }
  return {
    verdict: nEscape > 0 ? 'saddle' : 'maximum',
    gradNorm2: n2,
    gradNormInf: ninf,
    eigenvalues: eig,
    nEscape,
    nFlat,
    nCurved,
  };
}

// ── Quench: polish at the final objective under a strict plateau ───────────────

export interface QuenchResult {
  figure: Figure;
  /** Exact (panel) score before and after — the gain a user would see. */
  exactBefore: number;
  exactAfter: number;
  steps: number;
  /** L2 parameter displacement — how far the polish walked (valley drift included). */
  drift: number;
  byCap: boolean;
}

/**
 * Polish `figure` against the FINAL objective: fresh Adam at the (finer) quench lr, annealing off,
 * plateau ~300× stricter than the live session's. This is the certification counterpart of the
 * session's exploration phase — any exactAfter − exactBefore > 0 measures premature termination.
 */
export function quench(figure: Figure, data: DataSet, cfg: Config = config): QuenchResult {
  const d = cfg.diagnose;
  const fc = finalCfg(cfg);
  const frame = frameFromConfig(fc);
  const page = pageFromConfig(fc);
  const scoreAt = (f: Figure): number => scoreExact(f, data, fc, frame, page).total;
  const exactBefore = scoreAt(figure);

  let theta = cloneFigure(figure);
  const adam = initAdam(N_PARAMS);
  const conv = initConvergence();
  const plateau = {
    windowSize: d.quench.windowSize,
    plateauEps: d.quench.plateauEps,
    plateauRelEps: d.quench.plateauRelEps,
    minSteps: d.quench.minSteps,
    maxSteps: d.quench.maxSteps,
  };
  const hp = { ...fc.adam, lr: d.quench.lr };
  let steps = 0;
  for (;;) {
    const gs = gradScore(theta, data, fc, frame, page);
    theta = adamStep(theta, gs.grad, adam, hp);
    steps += 1;
    if (pushScore(conv, gs.score, plateau)) break;
  }
  let drift = 0;
  for (let i = 0; i < theta.length; i++) {
    const dx = theta[i]! - figure[i]!;
    drift += dx * dx;
  }
  return {
    figure: theta,
    exactBefore,
    exactAfter: scoreAt(theta),
    steps,
    drift: Math.sqrt(drift),
    byCap: conv.byCap,
  };
}

// ── Line probe: exact score along the straight interpolation A→B ───────────────

export interface ProbeResult {
  /** Scores at samples t = 0 … 1 inclusive, uniformly spaced. */
  scores: Float64Array;
  /** min over the path minus min(S_A, S_B): < 0 means the path dips BELOW both ends. */
  dip: number;
  /** Barrier from the LOWER end: max(0, min(S_A,S_B) − min over the path). 0 ⇒ no wall. */
  barrier: number;
  /** True iff the score is non-decreasing (within tolQ) from the lower-scoring end to the higher. */
  monotone: boolean;
}

export function lineProbe(
  scoreFn: ScoreFn,
  a: Float64Array,
  b: Float64Array,
  samples: number = config.diagnose.probeSamples,
  tol = 1e-9,
): ProbeResult {
  const n = Math.max(2, samples);
  const scores = new Float64Array(n);
  const theta = new Float64Array(a.length);
  for (let s = 0; s < n; s++) {
    const t = s / (n - 1);
    for (let i = 0; i < a.length; i++) theta[i] = (1 - t) * a[i]! + t * b[i]!;
    scores[s] = scoreFn(theta);
  }
  let pathMin = Infinity;
  for (const v of scores) pathMin = Math.min(pathMin, v);
  const endMin = Math.min(scores[0]!, scores[n - 1]!);
  const dip = pathMin - endMin;
  const barrier = Math.max(0, endMin - pathMin);
  // Walk from the lower end toward the higher: monotone ⇔ never decreases beyond tol.
  const forward = scores[0]! <= scores[n - 1]!;
  let monotone = true;
  for (let s = 1; s < n && monotone; s++) {
    const prev = forward ? scores[s - 1]! : scores[n - s]!;
    const next = forward ? scores[s]! : scores[n - 1 - s]!;
    if (next < prev - tol) monotone = false;
  }
  return { scores, dip, barrier, monotone };
}
