// src/core/inkMark.test.ts — the visible-mark ink gate (2026-12-15).
//
// The agreement bonus pays a pair of readings that give the same numbers along the same drawn
// ink, item by item, weighted by an ink gate. Two kinds of pair need different gates:
//   • two POINT readings (top y vs bottom y, left x vs right x) or two EXTENTS (length vs |rise|)
//     of one segment differ by at most its length, so a short segment makes them agree for free —
//     they keep the σ-scale θ_ink gate (the whisker-dot collapse stays dead);
//   • a MIXED pair, a point reading vs an extent (upper y ≡ length), is not bounded by the length —
//     a short floating bar fails it — so it needs only a VISIBLE MARK (markTheta, markSharpness).
// These tests try to break: the classification, the whisker trick, short bars' full credit, the
// floating-bar refusal, the exact-zero dot collapse, and the off-switch.

import { describe, it, expect } from 'vitest';
import { config, N_ITEMS, type Config } from '../config';
import { scoreExact } from './score';
import { PathCacheExact } from './pathCache';
import { frameFromConfig, pageFromConfig } from './frame';
import { carriers, carrierFor, allCarriers } from './measurements/registry';
import { isExtent, markGateOf } from './measurements/paths';
import { wellSeparatedData, valueScale, dotCollapseChart, gradedObjective, goldenBarChart } from './fixtures';
import type { Figure } from './figure';

const data = wellSeparatedData();
const K = valueScale(data);
const LENGTH = 'page.displacement.magnitude';
const RISE = 'page.displacement.projPerp';
const UPPER_Y = 'frame.hi.projPerp';
const LOWER_Y = 'frame.lo.projPerp';
const MID_Y = 'frame.midpoint.projPerp';
const build = (fill: (i: number) => [number, number, number, number]): Figure => {
  const f = new Float64Array(N_ITEMS * 4);
  for (let i = 0; i < N_ITEMS; i++) f.set(fill(i), 4 * i);
  return f;
};
const ov = (f: Figure, a: string, b: string, cfg: Config = config): number => {
  const all = carriers(cfg);
  return new PathCacheExact(f, frameFromConfig(cfg), pageFromConfig(cfg), cfg).overlap(carrierFor(a, all), carrierFor(b, all))!;
};
const coin = (f: Figure, cfg: Config = config): number => scoreExact(f, data, cfg).bonuses.coincidence;

describe('visible-mark ink gate: which pairs it covers', () => {
  it('extents are exactly the displacement readings; every other linear reading is a point reading', () => {
    for (const c of allCarriers(config)) {
      if (c.unitClass !== 'length') continue;
      expect(isExtent(c.measurement), c.id).toBe(c.measurement.part === 'displacement');
    }
    expect(isExtent(carrierFor(LENGTH, allCarriers(config)).measurement)).toBe(true);
    expect(isExtent(carrierFor(UPPER_Y, allCarriers(config)).measurement)).toBe(false);
  });
  it('defaults: a 1-unit mark at the half point, sharp (k = 4); θ_ink keeps the σ-scale 5', () => {
    expect(markGateOf(config)).toEqual({ theta: 1, k: 4 });
    expect(config.bonuses.coincidence.thetaInk).toBe(5);
    const old = { ...config, bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence } } } as Config;
    delete (old.bonuses.coincidence as Partial<Config['bonuses']['coincidence']>).markTheta;
    expect(markGateOf(old).theta).toBe(1); // a config without the field gets the default
  });
});

describe('visible-mark ink gate: short bars count, shortness tricks do not', () => {
  it('a grounded bar chart of tiny bars (2–3 units) keeps upper y ≡ length at ≈ full ink', () => {
    const tiny = build((i) => [5 + 8 * i, 0, 5 + 8 * i, 2 + (i % 4) * 0.3]);
    expect(ov(tiny, UPPER_Y, LENGTH)).toBeGreaterThan(0.95);
    // the graded σ-scale gate docked them to a fraction
    expect(ov(tiny, UPPER_Y, LENGTH, gradedObjective())).toBeLessThan(0.3);
    // …while the point-vs-point and extent-vs-extent pairs on the same tiny bars stay gated
    expect(ov(tiny, RISE, LENGTH)).toBeLessThan(0.3);
  });

  it('the whisker trick stays dead: 3-unit ticks on dots earn ≈ no agreement (top ≡ bottom ≡ middle)', () => {
    const whisker = build((i) => {
      const x = 5 + 10 * i;
      const y = K * data.values[i]!;
      return [x, y, x, y + 3];
    });
    expect(ov(whisker, LOWER_Y, UPPER_Y)).toBeLessThan(0.3);
    expect(ov(whisker, MID_Y, UPPER_Y)).toBeLessThan(0.3);
    expect(coin(whisker)).toBeLessThan(0.02); // measured 0.0112 (0.198 if every pair used the mark gate)
  });

  it('a floating bar chart cannot buy upper y ≡ length with the mark gate: the numbers disagree', () => {
    const floating = goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: 40 });
    const b = scoreExact(floating, data);
    expect(b.bonuses.pairs.some((p) => (p.a === UPPER_Y && p.b === LENGTH) || (p.a === LENGTH && p.b === UPPER_Y))).toBe(false);
  });

  it('a dot collapse is still EXACTLY zero under both gates (‖disp‖ = 0 ⇒ g = 0)', () => {
    const dots = dotCollapseChart(data);
    expect(ov(dots, UPPER_Y, LENGTH)).toBe(0);
    expect(ov(dots, LOWER_Y, UPPER_Y)).toBe(0);
    expect(coin(dots)).toBe(0);
  });

  it('off-switch: markTheta = θ_ink, markSharpness = 1 is the single-gate objective, bit for bit', () => {
    const f = goldenBarChart(data, { k: K });
    const single: Config = { ...config, bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, markTheta: 5, markSharpness: 1 } } };
    const g = gradedObjective();
    // the graded objective differs from `single` only by the visibility sharpness
    expect(scoreExact(f, data, { ...single, salience: { ...single.salience, sharpness: 1 } }).total).toBe(scoreExact(f, data, g).total);
  });
});
