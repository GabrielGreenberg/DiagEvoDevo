// src/core/fidelity/circular.test.ts — adversarial gate for reading angles on their circle
// (fidelity/circular.ts, config angles.unwrapAtGap). The bug it pins dead: a vertical bar's axial
// tilt θ_ax = π lies ON the atan2 cut, so bars vertical to 1e-13 read ±π alternately, the salience
// gate saw the loudest variation in the figure and the meaningless-variation penalty charged for it.

import { describe, it, expect } from 'vitest';
import { add, backward, mul, val, type Value } from '../autograd/engine';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import type { Figure } from '../figure';
import { scoreExact, scoreValue, type Breakdown } from '../score';
import { tauSymExact } from './ladder';
import { gapUnwrapShifts, unwrapAtGapN, unwrapAtGapV } from './circular';
import { mulberry32, uniform } from '../rng';
import { carriers } from '../measurements/registry';
import { seedToFigure } from '../figure';
import { dialChart, wellSeparatedData } from '../fixtures';

const TILT = 'page.displacement.angle';
const N = 12;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const withAngles = (on: boolean): Config => ({ ...config, angles: { ...config.angles, unwrapAtGap: on } });

/** Vertical bars at x = 10·(i+1), heights from the data; `jitter` nudges each top's x. */
function verticalBars(heights: ArrayLike<number>, jitter: (i: number) => number): Figure {
  const f = new Float64Array(4 * N);
  for (let i = 0; i < N; i++) {
    const x = 10 * (i + 1);
    f.set([x, 0, x + jitter(i), heights[i]!], 4 * i);
  }
  return f;
}
const tiltRow = (b: Breakdown) => b.relations.find((r) => r.key === 'sales')!.carriers.find((c) => c.id === TILT);

describe('gapUnwrapShifts: read a set of angles from its widest empty arc', () => {
  it('is the IDENTITY (null, same reference) whenever the cut already sits in the widest gap', () => {
    const rng = mulberry32(7);
    for (let t = 0; t < 200; t++) {
      const centre = uniform(rng, -2, 2);
      const c = Float64Array.from({ length: N }, () => centre + uniform(rng, -1, 1)); // span ≤ 2 < π+…
      expect(gapUnwrapShifts(c)).toBeNull();
      expect(unwrapAtGapN(c)).toBe(c);
    }
  });

  it('closes a straddle: angles jittered around ±π come back as one tight cluster', () => {
    const c = Float64Array.from({ length: N }, (_, i) => (i % 2 ? Math.PI - 1e-13 * i : -Math.PI + 1e-13 * i));
    const u = unwrapAtGapN(c);
    expect(Math.max(...Array.from(u)) - Math.min(...Array.from(u))).toBeLessThan(1e-11);
  });

  it('makes linear statistics ROTATION-invariant: any fan narrower than a half-turn, rotated across the cut', () => {
    const rng = mulberry32(11);
    for (let t = 0; t < 200; t++) {
      const fan = Float64Array.from({ length: N }, () => uniform(rng, -1.4, 1.4));
      const v = Float64Array.from({ length: N }, () => uniform(rng, 0, 1));
      const rot = uniform(rng, -Math.PI, Math.PI);
      const turned = unwrapAtGapN(fan.map((a) => wrap(a + rot)));
      // same pairwise order and same spread as the unrotated fan (up to a common 2π)
      expect(tauSymExact(turned, v)).toBeCloseTo(tauSymExact(fan, v), 12);
      const d = (x: ArrayLike<number>) => Array.from(x, (a) => a - x[0]!);
      const a = d(turned), b = d(fan);
      for (let i = 0; i < N; i++) expect(a[i]!).toBeCloseTo(b[i]!, 9);
    }
  });

  it('the Value twin adds CONSTANTS: same forward values, gradients pass through unchanged', () => {
    const raw = [Math.PI - 1e-9, -Math.PI + 2e-9, Math.PI - 3e-9, 0.5 - Math.PI];
    const leaves: Value[] = raw.map((x) => val(x));
    const out = unwrapAtGapV(leaves);
    const exact = unwrapAtGapN(raw);
    out.forEach((o, i) => expect(o.data).toBe(exact[i]));
    const root = out.reduce((acc, o, i) => add(acc, mul(val(i + 1), o)), val(0));
    backward(root);
    leaves.forEach((l, i) => expect(l.grad).toBe(i + 1));
  });
});

describe('score: vertical bars are vertical, whatever float noise their tops carry', () => {
  const d = seedToDataSet(1, config);
  const heights = Array.from(d.values, (v) => (80 * v) / Math.max(...Array.from(d.values)));
  const exact = verticalBars(heights, () => 0);
  const noisy = verticalBars(heights, (i) => (i % 3 === 0 ? 1e-13 : i % 3 === 1 ? -4e-13 : 0));

  it('the raw reading really does straddle the cut (the bug is reproduced, not assumed)', () => {
    const raw = scoreExact(noisy, d, withAngles(false));
    expect(tiltRow(raw)?.salience ?? 0).toBeGreaterThan(0.5);
  });

  it('read on the circle, the jittered figure scores as the exact one (to 1e-9) and tilt is silent', () => {
    const cfg = withAngles(true);
    const a = scoreExact(exact, d, cfg);
    const b = scoreExact(noisy, d, cfg);
    expect(Math.abs(a.total - b.total)).toBeLessThan(1e-9);
    expect(tiltRow(b)?.salience ?? 0).toBeLessThan(1e-12);
  });

  it('figures that never straddle the cut are bit-for-bit unchanged by the switch', () => {
    const rng = mulberry32(3);
    const angleIds = carriers(config).filter((c) => c.unitClass === 'angle');
    let tested = 0;
    for (let t = 0; t < 60; t++) {
      // shallow rightward segments: tilt within ±45° (θ_ax within ±90°), far from the cut
      const f = new Float64Array(4 * N);
      for (let i = 0; i < N; i++) {
        const x = uniform(rng, 5, 60), y = uniform(rng, 5, 60), dx = uniform(rng, 5, 20);
        f.set([x, y, x + dx, y + uniform(rng, -0.9, 0.9) * dx], 4 * i);
      }
      if (angleIds.some((c) => gapUnwrapShifts(c.measurement.extract(f)) !== null)) continue;
      tested++;
      expect(scoreExact(f, d, withAngles(true)).total).toBe(scoreExact(f, d, withAngles(false)).total);
    }
    expect(tested).toBeGreaterThan(20);
  });

  it('the differentiable path heals too: jittered = exact to 1e-9, with finite gradients', () => {
    const cfg = withAngles(true);
    const leaves = Array.from(noisy, (x) => val(x));
    const v = scoreValue(leaves, d, cfg).total;
    expect(Math.abs(v.data - scoreValue(Array.from(exact, (x) => val(x)), d, cfg).total.data)).toBeLessThan(1e-9);
    backward(v);
    for (const l of leaves) expect(Number.isFinite(l.grad)).toBe(true);
  });
});

describe('off-switch: angles.unwrapAtGap = false is the pre-2026-12-13 objective, bit for bit', () => {
  // The values the lookAggregation §6.1 pins held before the circular read (commit 83530dc): the
  // figures that straddle the cut moved, and switching the read off must bring them back exactly.
  const data = wellSeparatedData();
  const OLD: [string, Figure, number, number][] = [
    ['dial', dialChart(data), 0.2071240503590815, 0.17909862016859668],
    ['random#3', seedToFigure(3), 0.10930112322303287, 0.11860102122519058],
    ['random#7', seedToFigure(7), 0.08306683443499932, 0.07713102118782768],
    ['random#42', seedToFigure(42), 0.19960515221665892, 0.1899089775243095],
  ];
  it('exact and Value totals Object.is the old pins; with the read on, each of them moved', () => {
    // pinned on the graded visibility gate (salience.sharpness = 1; the threshold's own off-switch)
    const graded = (c: Config): Config => ({ ...c, salience: { ...c.salience, sharpness: 1 } });
    const off = graded(withAngles(false));
    for (const [name, f, exact, value] of OLD) {
      expect(Object.is(scoreExact(f, data, off).total, exact), `${name} exact`).toBe(true);
      expect(Object.is(scoreValue(Array.from(f, (x) => val(x)), data, off).total.data, value), `${name} value`).toBe(true);
      expect(scoreExact(f, data, graded(withAngles(true))).total, `${name} moved`).not.toBe(exact);
    }
  });
});
