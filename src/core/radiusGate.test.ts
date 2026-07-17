// src/core/radiusGate.test.ts
//
// Adversarial tests for the W3.2 bearing radius gate. The gate exists to close ONE measured
// defect — the origin-parking cliff (PROGRESS 2026-07-13): atan2 is undefined at the frame
// origin, the ungated objective was DISCONTINUOUS there (f(x + 1e-10·ĝ) − f(x) = −0.016), and it
// actively rewarded parking marks on the origin. The tests attack: (1) the weighted statistics'
// exact reduction at w ≡ 1 (any drift there silently changes every length carrier too);
// (2) equal-weight cancellation (a dial's needles share one radius — its rung values must be
// IDENTICAL, gated or not); (3) the gate's limits (origin ⇒ 0, far ⇒ 1); and (4) the cliff
// itself: the score must now be CONTINUOUS through the origin-parked configuration.

import { describe, expect, it } from 'vitest';
import { config, type Config } from '../config';
import { val, type Value } from './autograd/engine';
import { mean, variance, covariance, wmean, wvariance, wcovariance } from './autograd/ops';
import { meanN, varianceN, wmeanN, wvarianceN, wcovarianceN } from './statsN';
import { seedToDataSet } from './data';
import { segBase } from './figure';
import { pageGoldenBarChart, dialChart } from './fixtures';
import { frameFromConfig, pageFromConfig } from './frame';
import { fIntCirc, fIntCircExact, fRatio, fRatioExact, tauSym, tauSymExact } from './fidelity/ladder';
import { REGISTRY } from './measurements/registry';
import { gradcheckBuild } from './autograd/gradcheck';
import { buildLeaves } from './gradient';
import { scoreValue, scoreExact } from './score';
import { mulberry32, uniform } from './rng';

const rnd = (n: number, seed: number, lo = -5, hi = 5): number[] => {
  const rng = mulberry32(seed);
  return Array.from({ length: n }, () => uniform(rng, lo, hi));
};
const lift = (xs: number[]): Value[] => xs.map((x) => val(x));

describe('weighted moments reduce EXACTLY to unweighted at w ≡ 1', () => {
  const a = rnd(12, 1);
  const b = rnd(12, 2);
  const ones = Array.from({ length: 12 }, () => 1);

  it('exact forms', () => {
    expect(wmeanN(a, ones)).toBeCloseTo(meanN(a), 10);
    expect(wvarianceN(a, ones)).toBeCloseTo(varianceN(a), 10);
    expect(wcovarianceN(a, b, ones)).toBeCloseTo(covarianceN(a, b), 10);
  });

  it('Value forms', () => {
    const wa = lift(ones);
    expect(wmean(lift(a), wa).data).toBeCloseTo(mean(lift(a)).data, 10);
    expect(wvariance(lift(a), wa).data).toBeCloseTo(variance(lift(a)).data, 10);
    expect(wcovariance(lift(a), lift(b), wa).data).toBeCloseTo(covariance(lift(a), lift(b)).data, 10);
  });

  function covarianceN(x: number[], y: number[]): number {
    const mx = meanN(x);
    const my = meanN(y);
    let s = 0;
    for (let i = 0; i < x.length; i++) s += (x[i]! - mx) * (y[i]! - my);
    return s / x.length;
  }
});

describe('equal weights cancel: a common-radius dial is invariant under the gate', () => {
  const data = seedToDataSet(1, config);
  const dial = dialChart(data); // every needle at radius 40 from a common center

  it('fIntCirc with a constant weight vector equals the unweighted value', () => {
    const tilt = REGISTRY.get('page.displacement.angle')!;
    const theta = Array.from(tilt.extract(dial));
    const v = Array.from(data.values);
    const wConst = Array.from({ length: 12 }, () => 0.9846);
    // 6 digits, not 8: the weighted forms' Σw+ε normalization guard leaves an O(1e-8) footprint.
    expect(fIntCircExact(theta, v, config.eps.corrVar, wConst)).toBeCloseTo(
      fIntCircExact(theta, v, config.eps.corrVar),
      6,
    );
    expect(fIntCirc(lift(theta), lift(v), config.eps.corrVar, lift(wConst)).data).toBeCloseTo(
      fIntCirc(lift(theta), lift(v), config.eps.corrVar).data,
      6,
    );
  });

  it('tauSym and fRatio exact forms are likewise equal-weight invariant', () => {
    const c = rnd(12, 3, 0.5, 6);
    const v = rnd(12, 4, 1, 10);
    const wConst = Array.from({ length: 12 }, () => 0.7);
    expect(tauSymExact(c, v, wConst)).toBeCloseTo(tauSymExact(c, v), 10);
    expect(
      fRatioExact(c, v, config.sigma0Sq, config.ratioSign.kappa, config.eps.length, config.eps.sigDenom, wConst),
    ).toBeCloseTo(
      fRatioExact(c, v, config.sigma0Sq, config.ratioSign.kappa, config.eps.length, config.eps.sigDenom),
      10,
    );
  });
});

describe('the visibility weight itself', () => {
  // RE-TARGETED 2026-07-17 (sorted census, scratch/probe_census_repin.ts §8): the endpoint
  // bearings frame.{lo,hi}.angle are DEFERRED cells, so a parked START no longer feeds any
  // bearing. The surviving gated cells are fr·mid angle (midpoint radius) and tilt (‖disp‖²).
  const data = seedToDataSet(1, config);
  const thetaB = config.salience.thetaBearing;

  it('a MIDPOINT parked at the frame origin has weight EXACTLY 0; far midpoints ~1; tilt gates by length', () => {
    const f = pageGoldenBarChart(data);
    const b = segBase(0);
    // translate segment 0 so its midpoint sits at the origin (the gate reads the midpoint radius)
    const mx = (f[b]! + f[b + 2]!) / 2;
    const my = (f[b + 1]! + f[b + 3]!) / 2;
    f[b] = f[b]! - mx;
    f[b + 1] = f[b + 1]! - my;
    f[b + 2] = f[b + 2]! - mx;
    f[b + 3] = f[b + 3]! - my;
    const midAngle = REGISTRY.get('frame.midpoint.angle')!;
    const w = midAngle.visWeights!(f, thetaB);
    expect(w[0]!).toBeLessThan(1e-9); // measured exactly 0: ρ² = 0 at the origin
    // CENTERED page (2026-07-13): the golden spans x ∈ [−92, 92], so mid-index items sit NEAR the
    // origin (honestly gated!) — probe the far END of the row for the w ≈ 1 limit.
    expect(w[11]!).toBeGreaterThan(0.98); // x ≈ +92: midpoint radius ≫ θ_b (measured 0.9971)
    const tilt = REGISTRY.get('page.displacement.angle')!;
    const g = pageGoldenBarChart(data);
    const b0 = segBase(0);
    g[b0 + 2] = g[b0]!; // collapse segment 0
    g[b0 + 3] = g[b0 + 1]!;
    const wt = tilt.visWeights!(g, thetaB);
    expect(wt[0]!).toBeLessThan(1e-9); // ‖disp‖² = 0: a collapsed mark's tilt carries no weight
    expect(wt[6]!).toBeGreaterThan(0.9); // a tall bar's tilt is clearly readable (v[6] = 1000)
  });

  it('length-class readings expose NO weight extractor (ungated by construction)', () => {
    expect(REGISTRY.get('frame.hi.projPerp')!.visWeights).toBeUndefined(); // a sorted length-class cell
    expect(REGISTRY.get('page.displacement.magnitude')!.visWeights).toBeUndefined();
  });
});

describe('THE CLIFF IS CLOSED: the score is continuous through an origin-parked mark', () => {
  // RE-DERIVED 2026-07-17 (sorted census, scratch/probe_census_repin.ts §8): the atan2
  // singularity now lives where a surviving bearing's part vector vanishes — the MIDPOINT at the
  // frame origin (fr·mid angle). The old test parked a START point, which no longer feeds any
  // bearing (endpoint bearings are deferred cells). Parking = translating segment 0 so its
  // midpoint sits exactly on the origin.
  const data = seedToDataSet(1, config);
  const cfg: Config = { ...config, penalties: { ...config.penalties, offPageInk: 0.5 } };
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);

  const originParked = (): Float64Array => {
    const f = pageGoldenBarChart(data, cfg);
    const b = segBase(0);
    const mx = (f[b]! + f[b + 2]!) / 2;
    const my = (f[b + 1]! + f[b + 3]!) / 2;
    f[b] = f[b]! - mx;
    f[b + 1] = f[b + 1]! - my; // midpoint exactly at the origin: fr·mid angle's atan2(0,0) config
    f[b + 2] = f[b + 2]! - mx;
    f[b + 3] = f[b + 3]! - my;
    return f;
  };

  /** Translate segment 0 rigidly by (dx, dy) — moves the midpoint off the origin by exactly that. */
  const nudged = (at: Float64Array, dx: number, dy: number): Float64Array => {
    const off = Float64Array.from(at);
    const b = segBase(0);
    off[b] = off[b]! + dx;
    off[b + 1] = off[b + 1]! + dy;
    off[b + 2] = off[b + 2]! + dx;
    off[b + 3] = off[b + 3]! + dy;
    return off;
  };

  it('exact score moves O(δ) through the origin, not O(0.01) (was −0.016 at δ = 1e-10)', () => {
    const at = originParked();
    const sAt = scoreExact(at, data, cfg, frame, page).total;
    const sOff = scoreExact(nudged(at, 1e-6, 1e-6), data, cfg, frame, page).total;
    expect(Math.abs(sOff - sAt)).toBeLessThan(1e-4); // measured ≤ 1.4e-8 (probe §8)
  });

  it('and in every direction of departure, not just one', () => {
    const at = originParked();
    const sAt = scoreExact(at, data, cfg, frame, page).total;
    for (const [dx, dy] of [
      [1e-6, 0],
      [0, 1e-6],
      [-1e-6, 1e-6],
      [-1e-6, -1e-6],
    ] as const) {
      const sOff = scoreExact(nudged(at, dx, dy), data, cfg, frame, page).total;
      expect(Math.abs(sOff - sAt)).toBeLessThan(1e-4);
    }
  });

  it('gradchecks through the full tape at a RANDOMIZED near-origin figure', () => {
    // Randomized (healthy O(1) gradients) rather than the grounded fixture itself: eleven starts
    // sitting exactly on y = 0 put central FD astride pre-existing smoothed folds where relative-
    // L2 is ill-posed (gradient norm ≈ 0). The weighted forms' AD is separately certified to
    // relL2 ~ 1e-10 by the unit-level gradchecks above; this test covers the full-tape THREADING
    // with the gate region exercised (segment 0's MIDPOINT within 1 pu of the origin).
    const rng = mulberry32(21);
    const f = Float64Array.from(pageGoldenBarChart(data, cfg), (x) => x + uniform(rng, -2, 2));
    const b = segBase(0);
    const mx = (f[b]! + f[b + 2]!) / 2;
    const my = (f[b + 1]! + f[b + 3]!) / 2;
    f[b] = f[b]! + (0.5 - mx);
    f[b + 1] = f[b + 1]! + (0.3 - my); // midpoint at (0.5, 0.3): in the gate region, off the exact fold
    f[b + 2] = f[b + 2]! + (0.5 - mx);
    f[b + 3] = f[b + 3]! + (0.3 - my);
    const rep = gradcheckBuild(
      (leaves) => scoreValue(leaves, data, cfg, frame, page).total,
      Array.from(f),
      { h: config.gradcheck.epsFD, tol: config.gradcheck.tol },
    );
    expect(rep.pass).toBe(true);
  }, 60_000);

  it('the gate introduces no NEW Value/exact divergence (differential lockstep)', () => {
    // V and E totals differ by design (ordinal surrogate vs exact Kendall, ~0.05 at T = 0.1);
    // the invariant is that the origin-parked figure's V/E gap stays the same ORDER as the clean
    // figure's — the gate itself is exactly shared by both paths.
    const clean = pageGoldenBarChart(data, cfg);
    const parked = originParked();
    const gap = (f: Float64Array): number =>
      scoreExact(f, data, cfg, frame, page).total -
      scoreValue(buildLeaves(f), data, cfg, frame, page).total.data;
    // RE-MEASURED 2026-07-17 (probe §8): |Δgap| = 1.033e-2. Parking seg 0's midpoint at the
    // origin from the centered-page golden moves the whole segment ~92 pu — the ordinal
    // surrogate's slack shifts with that large figure change (both paths still share the gate
    // bit-for-bit; the shift is the tanh-vs-Kendall fork, not the gate). Bound 2e-2: ~2.5× below
    // the ~0.05 systematic gap this test guards (the pre-census 5e-3 documented the smaller
    // start-parking figure change).
    expect(Math.abs(gap(parked) - gap(clean))).toBeLessThan(2e-2);
  });
});

describe('weighted rung AD is exact (unit-level gradcheck through values AND weights)', () => {
  const rng = mulberry32(9);
  const v = Array.from({ length: 12 }, () => uniform(rng, 1, 10));
  const c0 = Array.from({ length: 12 }, () => uniform(rng, -3, 3));
  const w0 = Array.from({ length: 12 }, () => uniform(rng, 0.05, 1));
  const vv = v.map((x) => val(x));
  const mk =
    (f: (c: Value[], w: Value[]) => Value) =>
    (leaves: Value[]): Value =>
      f(leaves.slice(0, 12), leaves.slice(12));

  it('tauSym / fIntCirc / fRatio', () => {
    const cases: [string, (c: Value[], w: Value[]) => Value][] = [
      ['tauSym', (c, w) => tauSym(c, vv, config.T, 2, config.eps.absSmooth, config.eps.corrVar, w)],
      ['fIntCirc', (c, w) => fIntCirc(c, vv, config.eps.corrVar, w)],
      [
        'fRatio',
        (c, w) =>
          fRatio(c, vv, config.sigma0Sq, config.ratioSign.kappa, config.eps.length, config.eps.sigDenom, config.eps.absSmooth, w),
      ],
    ];
    for (const [, f] of cases) {
      const rep = gradcheckBuild(mk(f), [...c0, ...w0], { h: 1e-6, tol: 1e-5 });
      expect(rep.pass).toBe(true);
    }
  });
});
