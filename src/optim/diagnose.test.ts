// src/optim/diagnose.test.ts
//
// Adversarial tests for the W1 diagnostics (diagnose.ts). The numerics are generic over
// GradFn/ScoreFn, so every invariant is checked against ANALYTIC ground truth — a diagnostic
// tool that is itself uncertified would poison every conclusion built on it. Ascent semantics
// throughout: the score is MAXIMIZED, so a good endpoint is a 'maximum' and a positive
// eigenvalue is an ESCAPE direction.

import { describe, expect, it } from 'vitest';
import { config } from '../config';
import { seedToDataSet } from '../core/data';
import { saturatedGoldenBarChart, loudGoldenBarChart } from '../core/fixtures';
import { mulberry32, gaussian } from '../core/rng';
import {
  classifyStationarity,
  fdHessian,
  jacobiEigenvalues,
  lineProbe,
  quench,
  scoreExactFn,
  type GradFn,
} from './diagnose';

/** Quadratic ascent objective S(θ) = ½θᵀAθ + bᵀθ: ∇S = Aθ + b, Hessian ≡ A exactly. */
const quadGrad = (A: number[][], b: number[]): GradFn => {
  return (theta) => {
    const n = theta.length;
    const g = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      g[i] = b[i]!;
      for (let j = 0; j < n; j++) g[i] = g[i]! + A[i]![j]! * theta[j]!;
    }
    return g;
  };
};

describe('jacobiEigenvalues', () => {
  it('recovers an analytic spectrum exactly (rotated diagonal)', () => {
    // A = Rᵀ·diag(−3, 2)·R with R a 30° rotation — eigenvalues are −3 and 2 by construction.
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const d = [-3, 2];
    const A = [
      [c * c * d[0]! + s * s * d[1]!, c * s * (d[1]! - d[0]!)],
      [c * s * (d[1]! - d[0]!), s * s * d[0]! + c * c * d[1]!],
    ].map((r) => Float64Array.from(r));
    const eig = jacobiEigenvalues(A);
    expect(eig[0]).toBeCloseTo(-3, 10);
    expect(eig[1]).toBeCloseTo(2, 10);
  });

  it('is exact on diagonal matrices and returns ascending order', () => {
    const A = [
      [5, 0, 0],
      [0, -7, 0],
      [0, 0, 1],
    ].map((r) => Float64Array.from(r));
    const eig = jacobiEigenvalues(A);
    expect(Array.from(eig)).toEqual([-7, 1, 5]);
  });

  it('survives the all-zero matrix (no division blow-up)', () => {
    const A = [new Float64Array(2), new Float64Array(2)];
    const eig = jacobiEigenvalues(A);
    expect(eig[0]).toBe(0);
    expect(eig[1]).toBe(0);
  });
});

describe('fdHessian', () => {
  it('reproduces a known symmetric Hessian to machine-ish precision on a quadratic', () => {
    // FD of a LINEAR gradient is exact up to roundoff, so the tolerance can be brutal.
    const A = [
      [-2, 0.5, 0],
      [0.5, -1, 0.25],
      [0, 0.25, -3],
    ];
    const H = fdHessian(quadGrad(A, [0.1, -0.2, 0.3]), Float64Array.from([1, 2, -1]), 1e-3);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) expect(H[i]![j]!).toBeCloseTo(A[i]![j]!, 8);
    }
  });

  it('symmetrizes: H[i][j] === H[j][i] bit-exactly after construction', () => {
    const A = [
      [-2, 0.7],
      [0.7, -1],
    ];
    const H = fdHessian(quadGrad(A, [1, 1]), Float64Array.from([3, -4]), 1e-4);
    expect(H[0]![1]).toBe(H[1]![0]);
  });
});

describe('classifyStationarity (ascent semantics)', () => {
  const opts = { hFD: 1e-4, gradTol: 1e-8, eigZeroRelTol: 1e-6 };

  it('a negative-definite stationary point is a maximum', () => {
    const r = classifyStationarity(quadGrad([[-1, 0], [0, -2]], [0, 0]), Float64Array.from([0, 0]), opts);
    expect(r.verdict).toBe('maximum');
    expect(r.nCurved).toBe(2);
    expect(r.nEscape).toBe(0);
  });

  it('an indefinite stationary point is a saddle with counted escape directions', () => {
    const r = classifyStationarity(quadGrad([[-1, 0], [0, 3]], [0, 0]), Float64Array.from([0, 0]), opts);
    expect(r.verdict).toBe('saddle');
    expect(r.nEscape).toBe(1);
  });

  it('a MINIMUM of the ascended objective is also a saddle-class point (all escape)', () => {
    // Adversarial: a tool that conflated ascent/descent would call this a 'maximum'.
    const r = classifyStationarity(quadGrad([[2, 0], [0, 1]], [0, 0]), Float64Array.from([0, 0]), opts);
    expect(r.verdict).toBe('saddle');
    expect(r.nEscape).toBe(2);
  });

  it('flat invariance directions are counted, never held against a maximum', () => {
    const r = classifyStationarity(
      quadGrad([[-1, 0], [0, 0]], [0, 0]),
      Float64Array.from([0, 0]),
      opts,
    );
    expect(r.verdict).toBe('maximum');
    expect(r.nFlat).toBe(1);
    expect(r.nCurved).toBe(1);
  });

  it('any point with gradient above tolerance is non-stationary, spectrum skipped', () => {
    const r = classifyStationarity(quadGrad([[-1, 0], [0, -1]], [0, 0]), Float64Array.from([5, 0]), opts);
    expect(r.verdict).toBe('non-stationary');
    expect(r.eigenvalues.length).toBe(0);
    expect(r.gradNormInf).toBeCloseTo(5, 12);
  });
});

describe('lineProbe', () => {
  it('reports a barrier when the path dips below both ends', () => {
    // S(θ) = −(θ₀²−1)² : twin peaks at θ₀ = ±1 (S = 0), valley at 0 (S = −1).
    const scoreFn = (t: Float64Array): number => -((t[0]! * t[0]! - 1) ** 2);
    const r = lineProbe(scoreFn, Float64Array.from([-1]), Float64Array.from([1]), 101);
    expect(r.barrier).toBeCloseTo(1, 6);
    expect(r.monotone).toBe(false);
  });

  it('a monotone ascent has zero barrier and monotone=true, regardless of direction', () => {
    const scoreFn = (t: Float64Array): number => t[0]!;
    const up = lineProbe(scoreFn, Float64Array.from([0]), Float64Array.from([1]), 51);
    const down = lineProbe(scoreFn, Float64Array.from([1]), Float64Array.from([0]), 51);
    expect(up.barrier).toBe(0);
    expect(up.monotone).toBe(true);
    expect(down.barrier).toBe(0);
    expect(down.monotone).toBe(true);
  });

  it('a rise-then-fall path between unequal ends is NOT monotone but has no barrier', () => {
    const scoreFn = (t: Float64Array): number => -((t[0]! - 0.7) ** 2);
    const r = lineProbe(scoreFn, Float64Array.from([0]), Float64Array.from([1]), 101);
    expect(r.barrier).toBe(0);
    expect(r.monotone).toBe(false);
  });
});

describe('quench (integration, real objective)', () => {
  it('recovers score lost to a small perturbation of the golden bars', () => {
    const data = seedToDataSet(1, config);
    const cfg = {
      ...config,
      diagnose: {
        ...config.diagnose,
        quench: { ...config.diagnose.quench, maxSteps: 400, minSteps: 50, windowSize: 50 },
      },
    };
    const exact = scoreExactFn(data, cfg);
    const golden = saturatedGoldenBarChart(data);
    const rng = mulberry32(7);
    const perturbed = Float64Array.from(golden, (x) => x + gaussian(rng, 0, 1));
    const r = quench(perturbed, data, cfg);
    expect(r.exactBefore).toBeCloseTo(exact(perturbed), 10);
    expect(r.exactAfter).toBeGreaterThan(r.exactBefore);
    expect(r.steps).toBeGreaterThan(0);
    expect(r.drift).toBeGreaterThan(0);
    // ~8 s alone at the W3.2-gated tape; parallel suite load has pushed it past 30 s.
  }, 90_000);
});

describe('saturatedGoldenBarChart', () => {
  it('lifts the value carrier to the requested salience where the loud golden falls short', () => {
    const data = seedToDataSet(1, config);
    const theta = config.salience.thetaLen;
    const salienceOf = (fig: Float64Array): number => {
      // end-y = the value carrier of a golden layout: every 4th param starting at 3.
      const ys = Array.from({ length: 12 }, (_, i) => fig[4 * i + 3]!);
      const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
      const v = ys.reduce((a, b) => a + (b - mean) ** 2, 0) / ys.length;
      return v / (v + theta * theta);
    };
    expect(salienceOf(loudGoldenBarChart(data))).toBeLessThan(0.95); // the documented handicap
    expect(salienceOf(saturatedGoldenBarChart(data))).toBeCloseTo(0.99, 3);
  });
});
