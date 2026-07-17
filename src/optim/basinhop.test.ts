// src/optim/basinhop.test.ts
//
// Adversarial tests for the W2 move library + basin-hopping chain. The moves are checked as exact
// algebra (involutions, block exchanges, untouched-coordinate guarantees); the chain semantics on
// an analytic double well (a chain that cannot cross a 1-D barrier crosses nothing); and the
// headline regression on the real objective: REFLECTIONS RESCUE THE FLOATING FOLD — the
// hand-verified inter-basin move from the 2026-07-12 episode that gradient flow provably cannot
// make (the path passes through a collapsed, illegible segment).

import { describe, expect, it } from 'vitest';
import { N_ITEMS, config } from '../config';
import { seedToDataSet } from '../core/data';
import { segBase } from '../core/figure';
import type { Figure } from '../core/figure';
import { valueScale } from '../core/fixtures';
import { mulberry32 } from '../core/rng';
import { basinHop } from './basinhop';
import { scoreGradFn, scoreSmoothFn } from './diagnose';
import { lbfgsMaximize } from './lbfgs';
import { flipSegment, kickSegments, swapSegments } from './moves';
import type { GradFn, ScoreFn } from './diagnose';

describe('moves (exact algebra)', () => {
  const fig = (): Figure => Float64Array.from({ length: N_ITEMS * 4 }, (_, i) => i * 1.5 - 20);

  it('swapSegments exchanges exactly the two 4-blocks and is an involution', () => {
    const f = fig();
    const s = swapSegments(f, 2, 9);
    for (let k = 0; k < 4; k++) {
      expect(s[segBase(2) + k]).toBe(f[segBase(9) + k]);
      expect(s[segBase(9) + k]).toBe(f[segBase(2) + k]);
    }
    for (let i = 0; i < f.length; i++) {
      const inBlocks = (i >= segBase(2) && i < segBase(2) + 4) || (i >= segBase(9) && i < segBase(9) + 4);
      if (!inBlocks) expect(s[i]).toBe(f[i]);
    }
    expect(Array.from(swapSegments(s, 2, 9))).toEqual(Array.from(f));
  });

  it('flipSegment negates the displacement, fixes the start, and is an involution', () => {
    const f = fig();
    const b = segBase(5);
    const s = flipSegment(f, 5);
    expect(s[b]).toBe(f[b]);
    expect(s[b + 1]).toBe(f[b + 1]);
    expect(s[b + 2]! - s[b]!).toBeCloseTo(-(f[b + 2]! - f[b]!), 12);
    expect(s[b + 3]! - s[b + 1]!).toBeCloseTo(-(f[b + 3]! - f[b + 1]!), 12);
    expect(Array.from(flipSegment(s, 5))).toEqual(Array.from(f));
  });

  it('kickSegments perturbs exactly `count` segments and is rng-reproducible', () => {
    const f = fig();
    const a = kickSegments(f, 3, 5, mulberry32(42));
    const b = kickSegments(f, 3, 5, mulberry32(42));
    expect(Array.from(a)).toEqual(Array.from(b)); // seeded determinism
    let touched = 0;
    for (let i = 0; i < N_ITEMS; i++) {
      const base = segBase(i);
      const moved = [0, 1, 2, 3].some((k) => a[base + k] !== f[base + k]);
      if (moved) touched += 1;
    }
    expect(touched).toBe(3);
  });
});

describe('basinHop (analytic double well)', () => {
  // S(x) = −(x²−1)² + 0.4x: two basins near ±1; the +1 basin is globally better by ~0.8 with a
  // barrier at x≈0 that pure ascent from −1 can never cross.
  const scoreFn: ScoreFn = (x) => -((x[0]! * x[0]! - 1) ** 2) + 0.4 * x[0]!;
  const gradFn: GradFn = (x) =>
    Float64Array.from([-4 * x[0]! * (x[0]! * x[0]! - 1) + 0.4]);
  const signFlip = {
    weight: 1,
    move: { name: 'sign-flip', apply: (x: Float64Array) => Float64Array.from([-x[0]!]) },
  };

  // Note: quench starts NEAR the bad local max (−0.95). From further out (e.g. −1.2) L-BFGS's
  // unit-scale first step can vault this toy's O(1)-wide barrier outright — a real property of
  // the line search worth knowing, not a bug: quench is only basin-confined when basins are wide
  // relative to the step scale, which holds on the 48-d objective (O(100 pu) basins) but not on
  // a 1-D toy well.
  it('pure quench from the bad basin stays in the bad basin (the control)', () => {
    const r = lbfgsMaximize(scoreFn, gradFn, Float64Array.from([-0.95]), { gradTol: 1e-10 });
    expect(r.x[0]).toBeLessThan(0);
  });

  it('the chain crosses to the global basin via the discrete move', () => {
    const r = basinHop(scoreFn, gradFn, Float64Array.from([-0.95]), [signFlip], mulberry32(3), {
      hops: 4,
      tHop: 0,
      quench: { gradTol: 1e-10, maxIter: 200 },
    });
    expect(r.bestX[0]!).toBeGreaterThan(0.9); // found the + well
    expect(r.bestScore).toBeGreaterThan(0.3);
  });

  it('greedy (tHop = 0) never accepts a downhill hop', () => {
    const r = basinHop(scoreFn, gradFn, Float64Array.from([1.1]), [signFlip], mulberry32(5), {
      hops: 6,
      tHop: 0,
      quench: { gradTol: 1e-10, maxIter: 200 },
    });
    // From the GOOD basin every sign-flip proposal quenches worse; none may be accepted.
    expect(r.accepts).toBe(0);
    for (const rec of r.records) expect(rec.accepted).toBe(false);
  });

  it('a hot chain (large tHop) does accept downhill hops (Metropolis is live)', () => {
    const r = basinHop(scoreFn, gradFn, Float64Array.from([1.1]), [signFlip], mulberry32(5), {
      hops: 12,
      tHop: 100,
      quench: { gradTol: 1e-10, maxIter: 200 },
    });
    expect(r.accepts).toBeGreaterThan(0);
    // Best-so-far tracking must keep the global optimum even after downhill acceptance.
    expect(r.bestX[0]!).toBeGreaterThan(0.9);
  });
});

describe('reflections rescue the floating fold (real objective, pinned regression)', () => {
  it('flip-the-down-bars + quench beats quench alone from the fold basin', () => {
    const data = seedToDataSet(1, config);
    const smooth = scoreSmoothFn(data, config);
    const grad = scoreGradFn(data, config);
    // PAGE-SCALE fold (2026-07-13, offPageInk promotion): the original x-spacing-100 layout spans
    // x → 1105 — off-page under the certified objective, where both variants sit on the term's
    // flat plateau and the basin comparison scrambles. The regression tracks the CERTIFIED
    // objective, so the fold now lives on the page: same structure (common floating baseline at
    // mid-range, end-y = k·v exactly through the true zero, low-value bars pointing DOWN).
    const k = valueScale(data, 95);
    const h = 17;
    const fold = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const x = 4 + i * 8.4;
      fold[b] = x;
      fold[b + 1] = h;
      fold[b + 2] = x;
      fold[b + 3] = k * data.values[i]!;
    }
    const budget = { maxIter: 150 };
    const stay = lbfgsMaximize(smooth, grad, fold, budget);
    // The composed discrete move gradient flow cannot make: reflect every down-bar about its base.
    let flipped: Figure = fold;
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      if (flipped[b + 3]! < flipped[b + 1]!) flipped = flipSegment(flipped, i);
    }
    const moved = lbfgsMaximize(smooth, grad, flipped, budget);
    expect(moved.score).toBeGreaterThan(stay.score);
  }, 120_000);
});
