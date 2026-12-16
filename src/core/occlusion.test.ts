// src/core/occlusion.test.ts — adversarial tests for item visibility (core/occlusion.ts).
//
// Invariants tried here:
//   • legible figures are untouched: bars, floating bars, dots → V = 1 (to float precision) and
//     the score equals the score with occlusion off;
//   • the collapsed figure (Gabriel's screenshot, 2026-12-16: every segment along one line, short
//     ones inside long ones) fails, and so does a pile of identical segments;
//   • a short bar is never docked for being short (only for being covered);
//   • a fan's long spokes are found by their exposed length although their hub is covered;
//   • exchange: swapping a segment's endpoints leaves V AND its gradient bit-identical;
//   • the Value node's gradient matches finite differences; the exact and Value V agree;
//   • off-switch: on = false is the old score bit for bit.

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS } from '../config';
import { backward, val } from './autograd/engine';
import { centralDiff, relL2 } from './autograd/gradcheck';
import { seedToDataSet } from './data';
import { segBase, SEG, seedToFigure, type Figure } from './figure';
import { gradedObjective, noOcclusion, pageGoldenBarChart, floatingGoldenBarChart, dotCollapseChart } from './fixtures';
import { gradScore } from './gradient';
import { itemVisibilityExact, itemVisibilityValue } from './occlusion';
import { scoreExact } from './score';

const data = seedToDataSet(1);

const fig = (segs: [number, number, number, number][]): Figure => {
  const f = new Float64Array(N_ITEMS * 4);
  segs.forEach((s, i) => f.set(s, segBase(i)));
  return f;
};
/** Gabriel's collapsed figure: nested horizontal segments on one line, from x = v_i to a common end. */
const collapsed = (): Figure => fig(Array.from(data.values, (v, i): [number, number, number, number] => [(v / 1000) * 80, 40, 90 - 0.01 * i, 40]));
/** Twelve identical segments (a pile-up). */
const pile = (): Figure => fig(Array.from({ length: N_ITEMS }, (): [number, number, number, number] => [10, 10, 60, 70]));
/** Vertical bars 7.5 apart, heights from the data (some very short). */
const bars = (): Figure => pageGoldenBarChart(data, config, 1);
/** A full-circle fan of equal 60-long spokes from one hub. */
const fan = (): Figure =>
  fig(Array.from({ length: N_ITEMS }, (_, i): [number, number, number, number] => {
    const a = (2 * Math.PI * i) / N_ITEMS;
    return [50, 50, 50 + 40 * Math.cos(a), 50 + 40 * Math.sin(a)];
  }));
const swapEnds = (f: Figure, which: number[]): Figure => {
  const g = Float64Array.from(f);
  for (const i of which) {
    const b = segBase(i);
    g[b + SEG.SX] = f[b + SEG.EX]!;
    g[b + SEG.SY] = f[b + SEG.EY]!;
    g[b + SEG.EX] = f[b + SEG.SX]!;
    g[b + SEG.EY] = f[b + SEG.SY]!;
  }
  return g;
};
const Vvalue = (f: Figure): number => itemVisibilityValue(Array.from(f, (x) => val(x)), config)!.data;

describe('item visibility: legible figures are untouched', () => {
  it('bars, floating bars and a dot plot: every item found, V = 1, the score unchanged', () => {
    for (const [name, f] of [
      ['bars', bars()],
      ['floating bars', floatingGoldenBarChart(data)],
      ['dots', dotCollapseChart(data)],
    ] as const) {
      const v = itemVisibilityExact(f, config);
      expect(v.V, name).toBeGreaterThan(1 - 1e-9);
      expect(scoreExact(f, data).total, name).toBeCloseTo(scoreExact(f, data, noOcclusion()).total, 8);
    }
  });

  it('a short bar is never docked for being short: the shortest bars are fully exposed', () => {
    const v = itemVisibilityExact(bars(), config);
    const order = Array.from(data.values.keys()).sort((a, b) => data.values[a]! - data.values[b]!);
    for (const i of order.slice(0, 3)) {
      expect(v.exposed[i]!, `item ${i} (value ${data.values[i]!.toFixed(1)})`).toBeGreaterThan(0.999);
      expect(v.visible[i]!).toBeGreaterThan(0.999);
    }
  });

  it("a fan's spokes are all found: their hub is covered but each shows its outer stretch", () => {
    const v = itemVisibilityExact(fan(), config);
    for (let i = 0; i < N_ITEMS; i++) {
      expect(v.exposed[i]!).toBeLessThan(1); // the hub IS covered…
      expect(v.visible[i]!, `spoke ${i}`).toBeGreaterThan(0.99); // …yet every spoke is found
    }
  });
});

describe('item visibility: collapsed figures fail', () => {
  it("Gabriel's collapsed figure: almost no item is found, and the threshold now kills its score", () => {
    const f = collapsed();
    const v = itemVisibilityExact(f, config);
    expect(v.V).toBeLessThan(0.2);
    const on = scoreExact(f, data).reward;
    const off = scoreExact(f, data, noOcclusion()).reward;
    expect(off).toBeGreaterThan(0.5); // its readings DO spread: the old threshold passed it
    expect(on).toBeLessThan(0.2 * off);
  });

  it('a pile of identical segments: nothing is found (V = 0)', () => {
    expect(itemVisibilityExact(pile(), config).V).toBeLessThan(1e-6);
  });

  it('covering is graded by distance: two parallel bars merge only within about a stroke width', () => {
    const pair = (gap: number): Figure => {
      const segs: [number, number, number, number][] = Array.from({ length: N_ITEMS }, (_, i) => [200 + 20 * i, 0, 200 + 20 * i, 30]);
      segs[0] = [0, 0, 0, 30];
      segs[1] = [gap, 0, gap, 30];
      return fig(segs);
    };
    const s = config.salience.occlusion.strokeWidth;
    expect(itemVisibilityExact(pair(0), config).visible[0]!).toBeLessThan(1e-6);
    expect(itemVisibilityExact(pair(0.5 * s), config).visible[0]!).toBeLessThan(0.05);
    expect(itemVisibilityExact(pair(2 * s), config).visible[0]!).toBeGreaterThan(0.99);
    // and monotone in between
    let prev = -1;
    for (let g = 0; g <= 3 * s; g += s / 8) {
      const x = itemVisibilityExact(pair(g), config).visible[0]!;
      expect(x).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = x;
    }
  });
});

describe('item visibility: exchange, gradients, lockstep', () => {
  const figures: [string, Figure][] = [
    ['random 3', seedToFigure(3)],
    ['random 7', seedToFigure(7)],
    ['collapsed', collapsed()],
    ['fan', fan()],
  ];

  it('swapping endpoints leaves V and the whole score gradient bit-identical (permuted)', () => {
    for (const [name, f] of figures) {
      const which = [0, 3, 5, 11];
      const g = swapEnds(f, which);
      expect(Object.is(itemVisibilityExact(g, config).V, itemVisibilityExact(f, config).V), name).toBe(true);
      const a = gradScore(f, data).grad;
      const b = gradScore(g, data).grad;
      for (let i = 0; i < N_ITEMS; i++) {
        const base = segBase(i);
        const map = which.includes(i) ? [2, 3, 0, 1] : [0, 1, 2, 3];
        for (let k = 0; k < 4; k++) expect(Object.is(b[base + map[k]!], a[base + k]), `${name} item ${i} leaf ${k}`).toBe(true);
      }
    }
  });

  it('the Value node equals the exact V and its gradient matches finite differences', () => {
    for (const [name, f] of figures) {
      expect(Vvalue(f), name).toBe(itemVisibilityExact(f, config).V);
      const leaves = Array.from(f, (x) => val(x));
      const V = itemVisibilityValue(leaves, config)!;
      backward(V);
      const ad = leaves.map((l) => l.grad);
      const fd = centralDiff((x) => itemVisibilityExact(Float64Array.from(x), config).V, Array.from(f), 1e-5);
      const scale = Math.max(...fd.map(Math.abs));
      if (scale < 1e-9) continue; // flat (all found or none found): nothing to check
      expect(relL2(ad, fd), name).toBeLessThan(1e-3); // fan: 2e-4 (FD noise on near-flat partials)
    }
  });

  it('off-switch: occlusion off builds no node (the pinned pre-2026-12-16 objective — lookAggregation, strongCoincidence and circular pins — reproduces bit for bit with it off)', () => {
    expect(itemVisibilityValue(Array.from(bars(), (x) => val(x)), noOcclusion())).toBeNull();
    expect(itemVisibilityExact(collapsed(), noOcclusion()).V).toBe(1);
    expect(gradedObjective().salience.occlusion.on).toBe(false);
  });
});
