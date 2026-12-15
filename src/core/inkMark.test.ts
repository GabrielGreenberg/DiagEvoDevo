// src/core/inkMark.test.ts — the figure-wide ink gate (2026-12-15).
//
// The agreement bonus pays a pair of readings that give the same numbers along the same drawn ink,
// and the inked-fraction bonus pays a measurement path the figure draws. Both weight item i by an
// ink gate, so that a figure of points (whose readings all coincide for free) earns nothing.
// Judged bar by bar, that gate docked a bar chart for its SMALL VALUES: short bars counted as
// little ink. Judged across the whole figure (config bonuses.coincidence.inkScope = 'figure'),
// every item gets G = ρᵏ/(1+ρᵏ), ρ = mean_i‖disp_i‖²/θ_ink² — once the figure as a whole lays
// down real lines, every segment counts in full, however short.
//
// These tests try to break it: short bars among tall ones, a data set of mostly low values, the
// whisker-dot trick (every segment short), whisker dots with a long tick added to buy the gate,
// the floating-bar refusal, the exact-zero dot collapse, the Value/Exact twins and the off-switch.

import { describe, it, expect } from 'vitest';
import { config, N_ITEMS, type Config } from '../config';
import { scoreExact } from './score';
import { PathCacheExact } from './pathCache';
import { frameFromConfig, pageFromConfig } from './frame';
import { carriers, carrierFor } from './measurements/registry';
import { inkGateOf, MeasurementPathsExact } from './measurements/paths';
import { labelFor, type DataSet } from './data';
import { wellSeparatedData, valueScale, dotCollapseChart, gradedObjective, goldenBarChart } from './fixtures';
import type { Figure } from './figure';

const data = wellSeparatedData();
const K = valueScale(data);
const LENGTH = 'page.displacement.magnitude';
const RISE = 'page.displacement.projPerp';
const UPPER_Y = 'frame.hi.projPerp';
const LOWER_Y = 'frame.lo.projPerp';
const MID_Y = 'frame.midpoint.projPerp';
const ITEM: Config = { ...config, bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, inkScope: 'item' } } };

const build = (fill: (i: number) => [number, number, number, number]): Figure => {
  const f = new Float64Array(N_ITEMS * 4);
  for (let i = 0; i < N_ITEMS; i++) f.set(fill(i), 4 * i);
  return f;
};
const gateOf = (f: Figure, cfg: Config = config): Float64Array =>
  new MeasurementPathsExact(f, frameFromConfig(cfg), pageFromConfig(cfg)).inkGate(inkGateOf(cfg));
const ov = (f: Figure, a: string, b: string, cfg: Config = config): number => {
  const all = carriers(cfg);
  return new PathCacheExact(f, frameFromConfig(cfg), pageFromConfig(cfg), cfg).overlap(carrierFor(a, all), carrierFor(b, all))!;
};
const coin = (f: Figure, d: DataSet = data, cfg: Config = config): number => scoreExact(f, d, cfg).bonuses.coincidence;
const dataOf = (values: number[]): DataSet => ({
  labels: Array.from({ length: N_ITEMS }, (_, i) => labelFor(i)),
  values: Float64Array.from(values),
  seed: -1,
});
/** Whisker dots: a short vertical tick of height h at each data point. */
const whiskers = (h: number, long: number[] = [], longH = 40): Figure =>
  build((i) => {
    const x = 5 + 10 * i;
    const y = K * data.values[i]!;
    return [x, y, x, y + (long.includes(i) ? longH : h)];
  });

describe('figure-wide ink gate: shape', () => {
  it('defaults: θ_ink 5, pass/fail (k = 4), judged across the figure; old configs get the defaults', () => {
    expect(inkGateOf(config)).toEqual({ theta: 5, k: 4, scope: 'figure' });
    const old = { ...config, bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence } } } as Config;
    const c = old.bonuses.coincidence as Partial<Config['bonuses']['coincidence']>;
    delete c.inkScope;
    delete c.inkSharpness;
    expect(inkGateOf(old)).toEqual({ theta: 5, k: 4, scope: 'figure' });
  });

  it('every item gets the SAME gate, equal to ρ⁴/(1+ρ⁴) of the mean squared extent', () => {
    const f = goldenBarChart(data, { k: K });
    const g = gateOf(f);
    let m = 0;
    for (let i = 0; i < N_ITEMS; i++) m += (K * data.values[i]!) ** 2;
    const rho = m / N_ITEMS / 25;
    for (let i = 0; i < N_ITEMS; i++) expect(g[i]).toBe(g[0]);
    expect(g[0]).toBeCloseTo(rho ** 4 / (1 + rho ** 4), 14);
  });

  it('scope "item" with k = 1 is the pre-2026-12-15 gate ‖d‖²/(‖d‖²+θ²), bit for bit', () => {
    const f = goldenBarChart(data, { k: K });
    const g = gateOf(f, gradedObjective());
    for (let i = 0; i < N_ITEMS; i++) {
      const d2 = (K * data.values[i]!) ** 2;
      expect(g[i]).toBe(d2 / (d2 + 25));
    }
  });
});

describe('figure-wide ink gate: small values are not docked', () => {
  it('the shortest bar (≈ 1 unit) counts in full beside the tall ones; bar by bar it barely counted', () => {
    const f = goldenBarChart(data, { k: K }); // value 10 → 1 unit
    expect(gateOf(f)[11]).toBeGreaterThan(0.999);
    expect(gateOf(f, ITEM)[11]).toBeLessThan(0.01);
    expect(gateOf(f, gradedObjective())[11]).toBeLessThan(0.05);
  });

  it('a data set of mostly LOW values earns the same agreement as an evenly spread one', () => {
    // eleven small values and one large: bar by bar, most of the bars would count as dots
    const low = dataOf([4.1, 3.2, 5.3, 2.4, 6.5, 3.6, 4.7, 2.8, 5.9, 3.0, 100, 4.4]);
    const even = dataOf([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 25, 45]);
    const chart = (d: DataSet): Figure => goldenBarChart(d, { k: valueScale(d) });
    const cLow = coin(chart(low), low);
    const cEven = coin(chart(even), even);
    expect(Math.abs(cLow - cEven)).toBeLessThan(0.02); // measured 0.241 vs 0.238
    // bar by bar, the low data set lost most of it (measured 0.032: total 1.665 vs 1.874;
    // the even set totals 1.882 either way)
    expect(coin(chart(low), low, ITEM)).toBeLessThan(cLow - 0.1);
    // upper y ≡ length counts every bar
    expect(ov(chart(low), UPPER_Y, LENGTH)).toBeGreaterThan(0.95);
  });
});

describe('figure-wide ink gate: shortness tricks stay dead', () => {
  it('whisker dots (every tick 3 units) earn ≈ no agreement: top ≡ bottom ≡ middle is free there', () => {
    const w = whiskers(3);
    expect(gateOf(w)[0]).toBeLessThan(0.02);
    expect(ov(w, LOWER_Y, UPPER_Y)).toBeLessThan(0.02);
    expect(ov(w, MID_Y, UPPER_Y)).toBeLessThan(0.02);
    expect(coin(w)).toBeLessThan(0.005); // measured 0.0003
  });

  it('buying the gate with long ticks does not pay: whisker dots + long ticks stay far below the bars', () => {
    const golden = scoreExact(goldenBarChart(data, { k: K }), data).total;
    for (const long of [[0], [0, 6], [0, 3, 6, 9]]) {
      const t = scoreExact(whiskers(3, long), data).total;
      // measured: golden 1.825; one long tick 1.548, two 1.489, four 1.442 (none 1.476)
      expect(t, `long ticks at ${long}`).toBeLessThan(golden - 0.2);
    }
  });

  it('a floating bar chart cannot buy upper y ≡ length: the numbers disagree', () => {
    const floating = goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: 40 });
    const b = scoreExact(floating, data);
    expect(b.bonuses.pairs.some((p) => (p.a === UPPER_Y && p.b === LENGTH) || (p.a === LENGTH && p.b === UPPER_Y))).toBe(false);
  });

  it('a dot collapse is EXACTLY zero (every ‖disp‖ = 0 ⇒ G = 0), under both scopes', () => {
    const dots = dotCollapseChart(data);
    for (const cfg of [config, ITEM]) {
      for (let i = 0; i < N_ITEMS; i++) expect(gateOf(dots, cfg)[i]).toBe(0);
      expect(ov(dots, UPPER_Y, LENGTH, cfg)).toBe(0);
      expect(coin(dots, data, cfg)).toBe(0);
    }
  });

  it('the honest |rise| ≡ length pair of tiny bars is not penalized by their shortness either', () => {
    const tiny = build((i) => (i === 0 ? [5, 0, 5, 100] : [5 + 8 * i, 0, 5 + 8 * i, 2 + (i % 4) * 0.3]));
    expect(ov(tiny, RISE, LENGTH)).toBeGreaterThan(0.95);
  });
});
