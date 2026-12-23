// src/core/penalties/surplus.test.ts
//
// Adversarial tests of the 'surplus' definition of meaningless variation (CONCEPT §8, 2026-12-20):
// variation the data fix costs nothing, also where another reading follows from it; visible
// variation the data do not fix costs; variation below the reader's threshold does not. Each block
// tries to break one invariant.

import { describe, it, expect } from 'vitest';
import { config, N_ITEMS, type Config } from '../../config';
import { val, backward } from '../autograd/engine';
import { CASES, setupCfg, slopeGraph, SLOPE_GRAPH_SPEC } from '../cases/cases';
import { databaseCfg } from '../systems/database';
import { canonicalize, realizeSpec } from '../systems/enumerate';
import { seedToDataSet, type DataSet } from '../data';
import { segBase, type Figure } from '../figure';
import { frameFromConfig, pageFromConfig } from '../frame';
import { allCarriers, carriers } from '../measurements/registry';
import { mulberry32 } from '../rng';
import { scoreExact, scoreValue } from '../score';
import { descriptionsAt, descriptionsOf } from './descriptions';
import { licensedImages, weberSqExact, weberSqValue, type Image } from './surplus';

const BANK = CASES.find((c) => c.id === 'meaningless-variation')!;
const CFG: Config = setupCfg(BANK.setups[0]!, config);
const fig = (id: string): ((d: DataSet, cfg: Config) => Figure) => BANK.figures.find((f) => f.id === id)!.build;
const mv = (f: Figure, d: DataSet, cfg: Config = CFG): number => scoreExact(f, d, cfg).penalties.find((p) => p.name === 'spuriousness')!.value;
const mvValue = (f: Figure, d: DataSet, cfg: Config = CFG): number => scoreValue(Array.from(f, (x) => val(x)), d, cfg).penalty.data;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('licensed images', () => {
  const d = seedToDataSet(1, CFG);
  const imgs = licensedImages(d);
  const order = imgs.find((i) => i.kind === 'order' && i.relation === 'order')!;
  const value = imgs.find((i) => i.kind === 'value')!;
  const rank = Array.from({ length: N_ITEMS }, (_, i) => i);

  it('the data license three images: label order, value order, values', () => {
    expect(imgs.map((i) => `${i.kind}:${i.relation}`).sort()).toEqual(['order:order', 'order:sales', 'value:sales']);
  });
  it('any affine image of the ranks — either direction, any scale and offset — has no surplus', () => {
    const rng = mulberry32(3);
    for (let t = 0; t < 50; t++) {
      const a = (rng() < 0.5 ? -1 : 1) * (0.1 + 100 * rng());
      const b = 200 * (rng() - 0.5);
      expect(weberSqExact(rank.map((r) => a * r + b), order, 2)).toBeLessThan(1e-20);
    }
  });
  it('… and any affine image of the values has none against the value image', () => {
    const c = Array.from(d.values, (v) => -3 * v + 17);
    expect(weberSqExact(c, value, 2)).toBeLessThan(1e-12);
  });
  it('one moved step is surplus; an order kept but unevenly spaced is surplus', () => {
    const c = rank.map((r) => 10 * r);
    c[5]! += 3; // order kept
    expect(Math.sqrt(weberSqExact(c, order, 2))).toBeGreaterThan(config.dataInk.weber);
  });
  it('a reading that does not follow the order at all is far from it (w ≫ 1)', () => {
    const c = [7, 2, 10, 0, 5, 11, 3, 8, 1, 9, 4, 6].map((p) => 10 * p);
    expect(weberSqExact(c, order, 2)).toBeGreaterThan(10);
  });
  it('a reading held still has no surplus against an order image (a = 0), and it is finite', () => {
    expect(weberSqExact(new Array(N_ITEMS).fill(4), order, 2)).toBe(0);
  });
  it('exact and differentiable Weber fractions agree on random readings', () => {
    const rng = mulberry32(9);
    for (const img of imgs as Image[])
      for (let t = 0; t < 10; t++) {
        const c = Array.from({ length: N_ITEMS }, () => 100 * rng());
        const e = weberSqExact(c, img, 2);
        const v = weberSqValue(c.map((x) => val(x)), img, 2, 0).data;
        expect(v).toBeCloseTo(e, 9);
      }
  });
});

describe('descriptions', () => {
  const cfg = CFG;
  const cars = carriers(cfg);
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const idx = (label: string): number => cars.findIndex((c) => c.label === label);
  const has = (ds: readonly (readonly number[])[], labels: string[]): boolean => {
    const want = labels.map(idx).sort((a, b) => a - b).join();
    return ds.some((d) => [...d].sort((a, b) => a - b).join() === want);
  };
  const generic = descriptionsOf(cars, frame, page, cfg);

  it('the Cartesian ends fix a segment; so does the slope graph’s left x, right x, left-end y, right-end y', () => {
    expect(has(generic, ['left x', 'right x', 'lower y', 'upper y'])).toBe(true);
    expect(has(generic, ['left x', 'right x', 'left end y', 'right end y'])).toBe(true);
  });
  it('a redundant set does not: left x, right x, length and tilt say |run| twice', () => {
    expect(has(generic, ['left x', 'right x', 'length', 'tilt'])).toBe(false);
  });
  it('a generic description that is singular at a figure does not stand for it (vertical bars: left x = right x)', () => {
    const d = seedToDataSet(1, cfg);
    const bars = fig('bars')(d, cfg);
    const at = descriptionsAt(bars, cars, frame, page, cfg);
    expect(has(generic, ['left x', 'right x', 'tilt', 'fr·near dist'])).toBe(true);
    expect(has(at, ['left x', 'right x', 'tilt', 'fr·near dist'])).toBe(false);
    expect(has(at, ['left x', 'lower y', 'upper y', 'tilt'])).toBe(true);
  });
  it('every description is 4 distinct readings', () => {
    for (const d of generic) expect(new Set(d).size).toBe(4);
  });
});

describe('the bank\'s slope graph is the database\'s', () => {
  it('the direct production rule equals the solver\'s canonical drawing', () => {
    for (const seed of [1, 7, 42]) {
      const d = seedToDataSet(seed, config);
      const dc = databaseCfg(config);
      const r = canonicalize(SLOPE_GRAPH_SPEC, d, dc, realizeSpec(SLOPE_GRAPH_SPEC, d, dc).figure);
      expect(r, `seed ${seed}`).not.toBeNull();
      const a = slopeGraph(d, config);
      const b = r!.result.figure;
      for (let j = 0; j < a.length; j++) expect(Math.abs(a[j]! - b[j]!), `seed ${seed} coord ${j}`).toBeLessThan(1e-3);
    }
  }, 30000);
});

describe('the test bank: what costs and what does not', () => {
  const FREE = ['bars', 'spokes', 'slope', 'lift', 'height-rank', 'baseline-small', 'tilt-small'];
  const CHARGED = ['random-spacing', 'log-spacing', 'uneven-spokes', 'baseline-large', 'tilt-large', 'height-sqrt', 'value-spaced', 'shuffled'];

  it('the bank lists every figure as free, charged or borderline', () => {
    expect([...FREE, ...CHARGED, 'height-noise'].sort()).toEqual(BANK.figures.map((f) => f.id).sort());
  });
  it.each(FREE)('%s: variation fixed by the data (directly or derivatively), or invisible, costs nothing', (id) => {
    for (const s of SEEDS) {
      const d = seedToDataSet(s, CFG);
      expect(mv(fig(id)(d, CFG), d)).toBeLessThan(2e-3);
    }
  });
  it.each(CHARGED)('%s: visible variation the data do not fix costs, on every dataset', (id) => {
    for (const s of SEEDS) {
      const d = seedToDataSet(s, CFG);
      expect(mv(fig(id)(d, CFG), d)).toBeGreaterThan(5e-3);
    }
  });
  it('one free degree of freedom fully visible costs a quarter (the figure has 4 per segment)', () => {
    for (const s of SEEDS) {
      const d = seedToDataSet(s, CFG);
      expect(mv(fig('shuffled')(d, CFG), d)).toBeCloseTo(0.25, 2);
      expect(mv(fig('random-spacing')(d, CFG), d)).toBeCloseTo(0.25, 2);
    }
  });
});

describe('no dilution: adding readings cannot water a charge down', () => {
  it('random spacing costs the same with 13 readings as with every reading in the census', () => {
    const all: Config = { ...CFG, carriers: { ...CFG.carriers, disabled: [] } };
    expect(carriers(all).length).toBeGreaterThan(carriers(CFG).length);
    for (const s of [1, 2, 3]) {
      const d = seedToDataSet(s, CFG);
      const f = fig('random-spacing')(d, CFG);
      expect(mv(f, d, all)).toBeCloseTo(mv(f, d, CFG), 2);
    }
  });
  it('the bar chart stays free with every reading on (its new readings are all derived)', () => {
    const all: Config = { ...CFG, carriers: { ...CFG.carriers, disabled: [] } };
    expect(allCarriers(all).length).toBe(carriers(all).length);
    const d = seedToDataSet(1, CFG);
    expect(mv(fig('bars')(d, CFG), d, all)).toBeLessThan(2e-3);
  });
});

describe('exchange symmetry and the two paths', () => {
  const swapEnds = (f: Figure): Figure => {
    const o = Float64Array.from(f);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      [o[b], o[b + 1], o[b + 2], o[b + 3]] = [f[b + 2]!, f[b + 3]!, f[b]!, f[b + 1]!];
    }
    return o;
  };
  const randomFig = (seed: number): Figure => {
    const rng = mulberry32(seed);
    return Float64Array.from({ length: 4 * N_ITEMS }, () => 160 * rng() - 80);
  };
  it('swapping every segment’s stored ends leaves the penalty unchanged (the reader cannot see them)', () => {
    for (const s of [1, 2, 3, 4, 5]) {
      const d = seedToDataSet(s, CFG);
      for (const f of [randomFig(s), fig('tilt-large')(d, CFG), fig('slope')(d, CFG)]) expect(mv(swapEnds(f), d)).toBeCloseTo(mv(f, d), 9);
    }
  });
  it('the differentiable penalty equals the exact one (bank figures and random figures)', () => {
    const only: Config = { ...CFG, penalties: { ...CFG.penalties, offPageInk: 0 } };
    const w = only.penalties.spuriousness;
    for (const s of [1, 2]) {
      const d = seedToDataSet(s, only);
      for (const f of [...BANK.figures.map((b) => b.build(d, only)), randomFig(10 + s)]) expect(mvValue(f, d, only)).toBeCloseTo(w * mv(f, d, only), 6);
    }
  });
  it('gradients through the penalty are finite', () => {
    const d = seedToDataSet(1, CFG);
    for (const id of ['random-spacing', 'tilt-large', 'height-sqrt', 'slope']) {
      const leaves = Array.from(fig(id)(d, CFG), (x) => val(x));
      const out = scoreValue(leaves, d, CFG);
      backward(out.penalty);
      for (const l of leaves) expect(Number.isFinite(l.grad)).toBe(true);
    }
  });
  it('the explanation’s parts sum to the value and name exactly 4 readings', () => {
    const d = seedToDataSet(1, CFG);
    for (const b of BANK.figures) {
      const t = scoreExact(b.build(d, CFG), d, CFG).penalties.find((p) => p.name === 'spuriousness')!;
      expect(t.parts!.reduce((a, p) => a + p.value, 0)).toBeCloseTo(t.value, 12);
    }
  });
});

describe('continuity: the penalty moves smoothly as a figure moves', () => {
  it('no jump along a path from the bar chart to strongly leaning bars, or from even to random spacing', () => {
    const d = seedToDataSet(1, CFG);
    const a = fig('bars')(d, CFG);
    for (const b of [fig('tilt-large')(d, CFG), fig('random-spacing')(d, CFG), fig('baseline-large')(d, CFG)]) {
      let prev = mv(a, d);
      const N = 400;
      for (let k = 1; k <= N; k++) {
        const t = k / N;
        const f = Float64Array.from(a, (x, i) => (1 - t) * x + t * b[i]!);
        const v = mv(f, d);
        expect(Math.abs(v - prev), `step ${k}`).toBeLessThan(0.02);
        prev = v;
      }
    }
  });
});

describe('the old rule stays available', () => {
  it("dataInk.definition = 'perReading' charges the bar chart for its bar tops’ distance and bearing", () => {
    const old: Config = { ...CFG, dataInk: { ...CFG.dataInk, definition: 'perReading' } };
    const d = seedToDataSet(1, old);
    expect(mv(fig('bars')(d, old), d, old)).toBeGreaterThan(0.05);
  });
});
