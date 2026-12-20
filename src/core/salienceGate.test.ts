// src/core/salienceGate.test.ts — the visibility gate as a pass/fail THRESHOLD (2026-12-13).
//
// Gabriel chose "make visibility a pass/fail threshold": a clearly visible reading counts fully,
// a sub-legible one earns nothing, and how much page a layout happens to use stops mattering.
// The gate is g(V) = ρᵏ/(1+ρᵏ), ρ = V/θ², k = config salience.sharpness. These tests try to
// break: the half point, monotonicity, saturation, the k = 1 off-switch (bit-exact), gradient
// finiteness, the value/exact twin, old configs without the field, and layout invariance.

import { describe, it, expect } from 'vitest';
import { val, backward } from './autograd/engine';
import { config, type Config } from '../config';
import { gateValue, gateExact, sharpnessOf, scoreExact } from './score';
import { wellSeparatedData, goldenBarChart, valueScale, midAnchorTrap, pageGoldenBarChart } from './fixtures';

const withK = (k: number): Config => ({ ...config, salience: { ...config.salience, sharpness: k } });
const THETA = config.salience.thetaLen;

describe('visibility gate: shape', () => {
  it('θ stays the just-legible point: g(θ²) = ½ for every sharpness', () => {
    for (const k of [1, 2, 3, 4, 6, 8]) {
      for (const th of [0.35, 0.7, 5, 10, 37]) expect(gateExact(th * th, th, k)).toBeCloseTo(0.5, 12);
    }
  });
  it('monotone non-decreasing in the spread, in [0, 1], 0 at no spread', () => {
    for (const k of [1, 2, 4, 8]) {
      expect(gateExact(0, THETA, k)).toBe(0);
      let prev = -1;
      for (let i = 0; i <= 400; i++) {
        const v = (i / 40) ** 3 * THETA * THETA; // 0 … 1000 θ²
        const g = gateExact(v, THETA, k);
        expect(g).toBeGreaterThanOrEqual(prev - 1e-15); // float rounding at saturation only
        expect(g).toBeLessThanOrEqual(1);
        prev = g;
      }
    }
  });
  it('the default saturates: 3σ-above-threshold counts fully, 3σ-below earns nothing', () => {
    const k = config.salience.sharpness;
    expect(k).toBeGreaterThanOrEqual(4);
    expect(gateExact(9 * THETA * THETA, THETA, k)).toBeGreaterThan(0.999);
    expect(gateExact(THETA * THETA / 9, THETA, k)).toBeLessThan(1e-3);
    // the graded gate (k = 1) does NOT: it still pays 10% less at 3σ
    expect(gateExact(9 * THETA * THETA, THETA, 1)).toBeLessThan(0.91);
  });
  it('k = 1 is the original V/(V+θ²), bit for bit (the off-switch)', () => {
    for (const v of [0, 1e-9, 0.3, 7, 100, 1234.5, 1e7]) {
      expect(gateExact(v, THETA, 1)).toBe(v / (v + THETA * THETA));
      expect(gateValue(val(v), THETA, 1).data).toBe(v / (v + THETA * THETA));
    }
  });
  it('value and exact twins agree; gradients are finite at 0 and at huge spreads', () => {
    for (const k of [1, 2, 4, 7]) {
      for (const v of [0, 1e-12, 0.5, 100, 1e4, 1e9]) {
        const x = val(v);
        const g = gateValue(x, THETA, k);
        expect(g.data).toBeCloseTo(gateExact(v, THETA, k), 12);
        backward(g);
        expect(Number.isFinite(x.grad), `k=${k} v=${v}`).toBe(true);
        expect(x.grad).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('a config written before the field existed falls back to the default, never NaN', () => {
    const old = { ...config, salience: { ...config.salience } } as Config;
    delete (old.salience as Partial<Config['salience']>).sharpness;
    expect(sharpnessOf(old)).toBe(config.salience.sharpness);
    const data = wellSeparatedData();
    const f = goldenBarChart(data, { k: valueScale(data) });
    expect(scoreExact(f, data, old).total).toBe(scoreExact(f, data).total);
  });
});

describe('visibility gate: layout constants stop mattering', () => {
  const data = wellSeparatedData();
  const K = valueScale(data);
  const full = goldenBarChart(data, { k: K, spacing: 10, x0: 5 }); // fills the page
  const shrunk = goldenBarChart(data, { k: 0.8 * K, spacing: 9, x0: 8 }); // the 80% convention
  const tiny = goldenBarChart(data, { k: 0.001 * K, spacing: 0.01, x0: 50 }); // sub-pixel
  it('the same bar chart drawn to 100% or 80% of the page scores alike (k = 1 did not)', () => {
    const gap = (cfg: Config) => Math.abs(scoreExact(full, data, cfg).reward - scoreExact(shrunk, data, cfg).reward);
    expect(gap(config)).toBeLessThan(0.02);
    expect(gap(withK(1))).toBeGreaterThan(0.04);
    expect(gap(withK(1))).toBeGreaterThan(3 * gap(config));
  });
  it('a sub-pixel copy still earns nothing (the gate still kills audit defect 3)', () => {
    const b = scoreExact(tiny, data);
    expect(b.quality).toBeLessThan(1e-3);
    expect(b.quality).toBeLessThan(scoreExact(full, data).quality / 100);
  });
  it('sharper only helps a legible figure: reward never drops as k grows', () => {
    let prev = -Infinity;
    for (const k of [1, 2, 3, 4, 6]) {
      const r = scoreExact(full, data, withK(k)).reward;
      expect(r).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = r;
    }
  });
});

describe('visibility gate: a consequence pinned as a documented hazard', () => {
  // MEASURED 2026-12-13, told to Gabriel: on the graded gate the mid-anchor trap (bars floating at
  // half height, so bottom, middle, top and length ALL scale with the value) lost to the page
  // goldens by +0.059 / +0.042, its half-spread readings docked. Under the threshold every one of
  // its redundant readings counts in full and the agreement bonus pays for them: the page golden
  // leads by only +0.021 (+0.025 with the figure-wide ink gate, 2026-12-15), and the MIRRORED
  // page golden trails by 0.003. The fix belongs to how
  // redundancy is paid (agreement bonus / repeat credit), not the gate. When that lands, the second
  // assertion fails loudly and this note retires with it.
  // 2026-12-20: RETIRED under the default 'surplus' meaningless variation (CONCEPT §8) — the page
  // golden now leads the trap by +0.067 and the mirrored golden leads it too. The hazard stays
  // pinned on the per-reading rule it was measured under.
  const data = wellSeparatedData();
  const perReading = { ...config, dataInk: { ...config.dataInk, definition: 'perReading' as const } };
  const trap = scoreExact(midAnchorTrap(data), data, perReading).total;
  it('under surplus meaningless variation both page goldens outrank the trap', () => {
    const t = scoreExact(midAnchorTrap(data), data).total;
    expect(scoreExact(pageGoldenBarChart(data, config, 1), data).total - t).toBeGreaterThan(0.05);
    expect(scoreExact(pageGoldenBarChart(data, config, -1), data).total).toBeGreaterThan(t);
  });
  it('the page golden still outranks the mid-anchor trap, narrowly', () => {
    const m = scoreExact(pageGoldenBarChart(data, config, 1), data, perReading).total - trap;
    // 2026-12-15 (figure-wide ink gate): neither figure's short bars lose agreement credit any
    // more (both rise ≈ +0.08); margin +0.025 — the trap's redundancy is what keeps it close.
    expect(m).toBeGreaterThan(0);
    expect(m).toBeLessThan(0.04);
  });
  it('HAZARD: the mirrored page golden falls just below the trap', () => {
    expect(scoreExact(pageGoldenBarChart(data, config, -1), data, perReading).total).toBeLessThan(trap);
  });
});
