// src/optim/lbfgs.ts
//
// W2 polish phase: limited-memory BFGS ASCENT (CONCEPT §9's "smooth local polishing", done
// properly). The W1 full-depth certification (PROGRESS 2026-07-13) found that first-order Adam
// cannot reach stationarity on this objective at any reasonable budget — even the golden fixture
// was still climbing after 10⁴ quench steps (gains of 1e-6/step along ill-conditioned valley
// directions). That is the textbook L-BFGS regime: a deterministic, smooth, cheap-gradient,
// 48-dimensional objective whose curvature spans orders of magnitude (Nocedal & Wright §7.2).
//
// Ascent convention: the public face MAXIMIZES the score (like gd.ts, the sign lives here in one
// place); internally the recursion is textbook minimization of f = −S. Line search is WEAK WOLFE
// (Armijo + curvature, Lewis–Overton bisection): the curvature condition guarantees every
// accepted pair satisfies yᵀs > 0, which is what keeps the memory from freezing on indefinite
// stretches. If the two-loop direction ever fails to ascend, the memory is dropped and the step
// restarts from steepest ascent. Termination is the STATIONARITY criterion the plateau heuristic
// lacks: ‖∇S‖∞ ≤ gradTol (the same tolerance diagnose.ts classifies with).

import { config } from '../config';
import type { GradFn, ScoreFn } from './diagnose';

export interface LbfgsOptions {
  memory?: number; // stored (s, y) pairs
  maxIter?: number; // outer iterations
  gradTol?: number; // ‖∇S‖∞ stationarity target (diagnose.gradTol by default)
  c1?: number; // Armijo slope fraction
  c2?: number; // weak-Wolfe curvature fraction (c1 < c2 < 1)
  maxLineSearch?: number; // backtracking halvings per iteration
}

export interface LbfgsResult {
  x: Float64Array;
  score: number;
  gradNormInf: number;
  iters: number;
  /** True iff ‖∇S‖∞ ≤ gradTol was reached (the stationarity certificate). */
  converged: boolean;
  /** Total scoreFn evaluations (line search) — the honest cost metric alongside iters gradFn calls. */
  scoreEvals: number;
}

const normInf = (v: Float64Array): number => {
  let m = 0;
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]!));
  return m;
};

const dot = (a: Float64Array, b: Float64Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/** The stepwise state (W2-GUI, 2026-07-13): one Chain/HopSession quench = one LbfgsState advanced
 *  an iteration per animation frame. lbfgsMaximize is the same algorithm as a closed loop — the
 *  stepwise-equivalence test pins them bit-exact. */
export interface LbfgsState {
  x: Float64Array;
  fx: number;
  g: Float64Array;
  /** Correction pairs of the internal minimization of f = −S (see lbfgsIterate). */
  S: Float64Array[];
  Yf: Float64Array[];
  rho: number[];
  iters: number;
  scoreEvals: number;
}

export type LbfgsOutcome = 'advanced' | 'converged' | 'stalled';

export function initLbfgs(scoreFn: ScoreFn, gradFn: GradFn, x0: Float64Array): LbfgsState {
  const x: Float64Array = Float64Array.from(x0);
  return { x, fx: scoreFn(x), g: gradFn(x), S: [], Yf: [], rho: [], iters: 0, scoreEvals: 1 };
}

/**
 * ONE L-BFGS ascent iteration (two-loop direction, weak-Wolfe line search, pair update) on the
 * state, in place. Returns 'converged' when ‖∇S‖∞ ≤ gradTol (before stepping), 'stalled' when no
 * acceptable step exists along the search direction, else 'advanced'.
 *
 * Internally this is TEXTBOOK minimization of f = −S (Nocedal–Wright Alg. 7.4) — the sign
 * shortcut of running the two-loop directly on ∇S with negated (ρ, y) is NOT equivalent (the
 * second-loop correction s·(α−β) breaks under it; caught by the analytic tests). Pairs:
 * s_k = x⁺−x, yf_k = ∇f⁺−∇f = −(g⁺−g); curvature condition yfᵀs > ε accepts concave-S stretches.
 */
export function lbfgsIterate(
  state: LbfgsState,
  scoreFn: ScoreFn,
  gradFn: GradFn,
  opts: LbfgsOptions = {},
): LbfgsOutcome {
  const o = config.lbfgs;
  const memory = opts.memory ?? o.memory;
  const gradTol = opts.gradTol ?? config.diagnose.gradTol;
  const c1 = opts.c1 ?? o.c1;
  const c2 = opts.c2 ?? o.c2;
  const maxLs = opts.maxLineSearch ?? o.maxLineSearch;

  const n = state.x.length;
  const { S, Yf, rho } = state;
  let x = state.x;
  let fx = state.fx;
  let g = state.g;

  {
    if (normInf(g) <= gradTol) {
      return 'converged';
    }

    // Two-loop on q = ∇f = −g gives r = H_f·∇f; the S-ascent direction is d = −r.
    const q = Float64Array.from(g, (v) => -v);
    const m = S.length;
    const alpha = new Array<number>(m);
    for (let k = m - 1; k >= 0; k--) {
      alpha[k] = rho[k]! * dot(S[k]!, q);
      for (let i = 0; i < n; i++) q[i] = q[i]! - alpha[k]! * Yf[k]![i]!;
    }
    if (m > 0) {
      // Initial scaling γ = sᵀyf / yfᵀyf (Nocedal–Wright 7.20); > 0 by the curvature condition.
      const gamma = dot(S[m - 1]!, Yf[m - 1]!) / Math.max(dot(Yf[m - 1]!, Yf[m - 1]!), 1e-300);
      for (let i = 0; i < n; i++) q[i] = q[i]! * gamma;
    }
    for (let k = 0; k < m; k++) {
      const beta = rho[k]! * dot(Yf[k]!, q);
      for (let i = 0; i < n; i++) q[i] = q[i]! + S[k]![i]! * (alpha[k]! - beta);
    }
    const d = Float64Array.from(q, (v) => -v);

    // The recursion must produce an ascent direction; if the curvature record misleads, drop the
    // memory and restart from steepest ascent (a standard safeguard).
    let slope = dot(g, d);
    if (!(slope > 0)) {
      S.length = 0;
      Yf.length = 0;
      rho.length = 0;
      d.set(g);
      slope = dot(g, g);
      if (!(slope > 0)) {
        return 'stalled';
      }
    }

    // WEAK-WOLFE line search (Lewis–Overton bisection), ascent form: Armijo
    // S(x+td) ≥ S(x) + c1·t·slope AND curvature g(x+td)ᵀd ≤ c2·slope. The curvature condition is
    // load-bearing, not cosmetic: with Armijo alone, an indefinite stretch can accept steps whose
    // pairs all violate yᵀs > 0 — the memory freezes and the same stale direction repeats forever
    // (caught by the Rosenbrock test). Weak Wolfe makes every accepted pair curvature-valid:
    // yfᵀs ≥ t·(1−c2)·slope > 0.
    let lo = 0;
    let hi = Infinity;
    let t = 1;
    let xNew: Float64Array | null = null;
    let fNew = -Infinity;
    let gNew: Float64Array | null = null;
    let armijoX: Float64Array | null = null; // best Armijo-only fallback if bisection exhausts
    let armijoF = -Infinity;
    let armijoG: Float64Array | null = null;
    for (let ls = 0; ls < maxLs; ls++) {
      const cand = new Float64Array(n);
      for (let i = 0; i < n; i++) cand[i] = x[i]! + t * d[i]!;
      const f = scoreFn(cand);
      state.scoreEvals++;
      if (f < fx + c1 * t * slope) {
        hi = t; // overshot: Armijo failed
      } else {
        const gc = gradFn(cand);
        if (f > armijoF) {
          armijoX = cand;
          armijoF = f;
          armijoG = gc;
        }
        if (dot(gc, d) > c2 * slope) {
          lo = t; // still ascending too steeply: not far enough for curvature
        } else {
          xNew = cand;
          fNew = f;
          gNew = gc;
          break;
        }
      }
      t = hi < Infinity ? 0.5 * (lo + hi) : 2 * t;
    }
    if (xNew === null && armijoX !== null) {
      // Bisection exhausted but an ascending point exists: take it (its pair is simply skipped
      // below if the curvature condition failed — rare, and strictly better than not moving).
      xNew = armijoX;
      fNew = armijoF;
      gNew = armijoG;
    }
    if (xNew === null || gNew === null) {
      // No acceptable step at any tried scale: numerically stationary along d.
      return 'stalled';
    }
    const s = new Float64Array(n);
    const yf = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      s[i] = xNew[i]! - x[i]!;
      yf[i] = g[i]! - gNew[i]!; // ∇f⁺ − ∇f with f = −S
    }
    const ys = dot(yf, s);
    if (ys > 1e-12) {
      S.push(s);
      Yf.push(yf);
      rho.push(1 / ys);
      if (S.length > memory) {
        S.shift();
        Yf.shift();
        rho.shift();
      }
    }
    x = xNew;
    fx = fNew;
    g = gNew;
    state.x = x;
    state.fx = fx;
    state.g = g;
    state.iters += 1;
    return 'advanced';
  }
}

/**
 * Maximize `scoreFn` from `x0` by L-BFGS ascent with a weak-Wolfe line search: initLbfgs +
 * lbfgsIterate to convergence/stall/maxIter. Deterministic; never steps to a lower score (a
 * failed line search ends the run rather than accept a bad step).
 */
export function lbfgsMaximize(
  scoreFn: ScoreFn,
  gradFn: GradFn,
  x0: Float64Array,
  opts: LbfgsOptions = {},
): LbfgsResult {
  const maxIter = opts.maxIter ?? config.lbfgs.maxIter;
  const gradTol = opts.gradTol ?? config.diagnose.gradTol;
  const state = initLbfgs(scoreFn, gradFn, x0);
  while (state.iters < maxIter) {
    const outcome = lbfgsIterate(state, scoreFn, gradFn, opts);
    if (outcome === 'converged') {
      return { x: state.x, score: state.fx, gradNormInf: normInf(state.g), iters: state.iters, converged: true, scoreEvals: state.scoreEvals };
    }
    if (outcome === 'stalled') {
      return { x: state.x, score: state.fx, gradNormInf: normInf(state.g), iters: state.iters, converged: false, scoreEvals: state.scoreEvals };
    }
  }
  const gInf = normInf(state.g);
  return { x: state.x, score: state.fx, gradNormInf: gInf, iters: state.iters, converged: gInf <= gradTol, scoreEvals: state.scoreEvals };
}
