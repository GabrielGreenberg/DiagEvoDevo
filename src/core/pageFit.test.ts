// src/core/pageFit.test.ts — adversarial gate for scoring diagrams as vector graphics
// (core/pageFit.ts, config scale.fitToPage). The claim: uniform scaling about the frame origin is
// an EXACT symmetry of the objective — both paths, every leaf of the breakdown — while anything
// that is not such a scaling still counts.

import { describe, it, expect } from 'vitest';
import { backward, val } from './autograd/engine';
import { config, type Config } from '../config';
import { seedToFigure, type Figure } from './figure';
import { frameFromConfig } from './frame';
import { scoreExact, scoreValue } from './score';
import { fitFactor, fitToPage } from './pageFit';
import { pageGoldenBarChart, wellSeparatedData, dialChart } from './fixtures';

const data = wellSeparatedData();
const frame = frameFromConfig(config);
const off: Config = { ...config, scale: { ...config.scale, fitToPage: false } };
const scaled = (f: Figure, k: number): Figure => f.map((v, i) => frame.origin[i % 2]! + k * (v - frame.origin[i % 2]!));
const figures: [string, Figure][] = [
  ['pageGolden', pageGoldenBarChart(data, config, 1)],
  ['dial', dialChart(data)],
  ['random#3', seedToFigure(3)],
  ['random#42', seedToFigure(42)],
];

describe('fitToPage: show the figure at page size', () => {
  it('puts the farthest endpoint exactly on the page edge, every endpoint inside', () => {
    const { x0, y0, x1, y1 } = config.pageBounds;
    for (const [name, f] of figures)
      for (const k of [0.01, 0.4, 1, 3, 250]) {
        const g = fitToPage(scaled(f, k), config, frame);
        let touches = false;
        for (let i = 0; i < g.length; i++) {
          const [lo, hi] = i % 2 ? [y0, y1] : [x0, x1];
          expect(g[i]!, `${name}×${k}`).toBeGreaterThanOrEqual(lo - 1e-9);
          expect(g[i]!, `${name}×${k}`).toBeLessThanOrEqual(hi + 1e-9);
          if (Math.abs(g[i]! - lo) < 1e-9 || Math.abs(g[i]! - hi) < 1e-9) touches = true;
        }
        expect(touches, `${name}×${k}`).toBe(true);
      }
  });

  it('is idempotent, and leaves a figure collapsed onto the origin alone (no division by zero)', () => {
    for (const [, f] of figures) {
      const g = fitToPage(f, config, frame);
      expect(fitFactor(g, config, frame).lambda).toBeCloseTo(1, 12);
    }
    const zero = new Float64Array(48).fill(0);
    expect(fitToPage(zero, config, frame)).toBe(zero);
  });
});

describe('score: uniform scaling about the origin is an exact symmetry', () => {
  it('scoreExact: total and every relation, bonus and penalty are unchanged at any zoom', () => {
    for (const [name, f] of figures) {
      const a = scoreExact(f, data);
      for (const k of [0.05, 0.7, 1.9, 40]) {
        const b = scoreExact(scaled(f, k), data);
        expect(Math.abs(b.total - a.total), `${name}×${k} total`).toBeLessThan(1e-9);
        a.relations.forEach((r, i) => expect(Math.abs(b.relations[i]!.aggregated - r.aggregated)).toBeLessThan(1e-9));
        a.penalties.forEach((p, i) => expect(Math.abs(b.penalties[i]!.value - p.value), `${name}×${k} ${p.name}`).toBeLessThan(1e-9));
      }
    }
  });

  it('the differentiable path too, and its gradient is orthogonal to zooming (no radial pull)', () => {
    for (const [name, f] of figures) {
      const leaves = Array.from(f, (x) => val(x));
      const t = scoreValue(leaves, data).total;
      expect(Math.abs(scoreValue(Array.from(scaled(f, 2.5), (x) => val(x)), data).total.data - t.data), name).toBeLessThan(1e-9);
      backward(t);
      // d/dk S(o + k(f − o)) at k = 1 is ∇S · (f − o): zero for a scale-invariant score
      let radial = 0;
      let norm = 0;
      leaves.forEach((l, i) => {
        const d = f[i]! - frame.origin[i % 2]!;
        radial += l.grad * d;
        norm += l.grad * l.grad;
      });
      expect(Math.abs(radial), name).toBeLessThan(1e-9 * Math.max(1, Math.sqrt(norm)) * 200);
    }
  });

  it('the two things a zoom is NOT stay visible: stretching one axis, and moving the origin', () => {
    const f = pageGoldenBarChart(data, config, 1);
    const base = scoreExact(f, data).total;
    const stretched = f.map((v, i) => (i % 2 ? v * 0.3 : v)); // flatten the bars only
    expect(Math.abs(scoreExact(stretched, data).total - base)).toBeGreaterThan(1e-3);
    const lifted = f.map((v, i) => (i % 2 ? v + 30 : v)); // float every bar off the axis
    expect(Math.abs(scoreExact(lifted, data).total - base)).toBeGreaterThan(1e-3);
  });

  it('two drawings of one system that differ only in size now tie; with the fit off, the bigger wins', () => {
    const f = pageGoldenBarChart(data, config, 1);
    const small = scaled(f, 0.6);
    expect(Math.abs(scoreExact(small, data).total - scoreExact(f, data).total)).toBeLessThan(1e-9);
    expect(scoreExact(f, data, off).total).toBeGreaterThan(scoreExact(small, data, off).total);
  });

  it('off-switch: scale.fitToPage = false is the previous objective, bit for bit', () => {
    // the lookAggregation §6.1 pins as they stood before the fit (commit 111c7a5)
    const OLD: [string, Figure, number, number][] = [
      ['pageGolden(+1)', pageGoldenBarChart(data, config, 1), 1.4630419862420092, 1.4234073917629753],
      ['dial', dialChart(data), 0.21291879259993934, 0.18478476920070566],
      ['random#3', seedToFigure(3), 0.10946564872234293, 0.11882664342605066],
    ];
    for (const [name, f, exact, value] of OLD) {
      expect(Object.is(scoreExact(f, data, off).total, exact), `${name} exact`).toBe(true);
      expect(Object.is(scoreValue(Array.from(f, (x) => val(x)), data, off).total.data, value), `${name} value`).toBe(true);
    }
  });
});
