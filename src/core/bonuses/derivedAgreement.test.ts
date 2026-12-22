// src/core/bonuses/derivedAgreement.test.ts
//
// ADVERSARIAL tests for agreement and DERIVED readings (config bonuses.coincidence.derived,
// 2026-12-22 — Gabriel: agreement must follow from a principle, not a carve-out). The principle is
// the data-ink rule's: count each visible fact once. A derived reading (Measurement.derived) is a
// function of other readings by definition, so its equalities are its parts' equalities.
//   1. under 'exempt' no agreement pair has a derived member, on random figures, both paths agree;
//   2. the test can fail: under 'paired' derived pairs do appear (a bar leaning right: upper y =
//      right-end y, one point read twice);
//   3. arranged equality survives: grounded upright bars keep upper y = length;
//   4. a tilted bar loses its free pair, and keeps only what is left of upper y = length;
//   5. x ↔ y symmetry: upright and horizontal bars earn the same bonus.

import { describe, it, expect } from 'vitest';
import { N_ITEMS, config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { seedToFigure, segBase, type Figure } from '../figure';
import { val } from '../autograd/engine';
import { allCarriers } from '../measurements/registry';
import { scoreExact, scoreValue } from '../score';
import { pageGoldenBarChart } from '../fixtures';
import { databaseCfg } from '../systems/database';

// the database readings: the derived ends are switched on there (the default census leaves them off)
const DB = databaseCfg(config);
const withRule = (derived: 'exempt' | 'paired'): Config => ({
  ...DB,
  bonuses: { ...DB.bonuses, coincidence: { ...DB.bonuses.coincidence, weight: 0.2, mode: 'strong', derived } },
});
const derivedIds = new Set(allCarriers(config).filter((c) => c.derived).map((c) => c.id));
const bars = (seed = 1): Figure => pageGoldenBarChart(seedToDataSet(seed, config), config, 1, config.ui.referenceAnchor);
const lean = (f: Figure, deg: number): Figure => {
  const g = Float64Array.from(f);
  const a = (deg * Math.PI) / 180;
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    const L = g[b + 3]! - g[b + 1]!;
    g[b + 2] = g[b]! + L * Math.sin(a);
    g[b + 3] = g[b + 1]! + L * Math.cos(a);
  }
  return g;
};
const pairs = (f: Figure, cfg: Config, seed = 1) => scoreExact(f, seedToDataSet(seed, cfg), cfg).bonuses.pairs;
const bonus = (f: Figure, cfg: Config, seed = 1) => scoreExact(f, seedToDataSet(seed, cfg), cfg).bonuses.coincidence;

describe('agreement counts each visible fact once', () => {
  it('derived readings exist (else every test below is vacuous)', () => {
    expect(derivedIds.size).toBeGreaterThan(0);
  });

  it("under 'exempt' no pair has a derived member; exact and differentiable bonuses agree", () => {
    const cfg = withRule('exempt');
    for (const s of [1, 2, 3, 4, 5, 6]) {
      const f = seedToFigure(s);
      for (const p of pairs(f, cfg)) expect(derivedIds.has(p.a) || derivedIds.has(p.b), `${p.aLabel} = ${p.bLabel}`).toBe(false);
      const d = seedToDataSet(1, cfg);
      const v = scoreValue(Array.from(f, (x) => val(x)), d, cfg);
      expect(Math.abs(v.bonus.data - scoreExact(f, d, cfg).bonuses.coincidence)).toBeLessThan(1e-6);
    }
    for (const p of pairs(lean(bars(), 15), cfg)) expect(derivedIds.has(p.a) || derivedIds.has(p.b)).toBe(false);
  });

  it("the test can fail: under 'paired' a bar leaning right pairs upper y with right-end y", () => {
    const ps = pairs(lean(bars(), 15), withRule('paired'));
    expect(ps.some((p) => derivedIds.has(p.a) || derivedIds.has(p.b))).toBe(true);
  });

  it('arranged equality survives: grounded upright bars keep upper y = length', () => {
    const ps = pairs(bars(), withRule('exempt'));
    const p = ps.find((x) => [x.aLabel, x.bLabel].includes('upper y') && [x.aLabel, x.bLabel].includes('length'));
    expect(p?.contribution ?? 0).toBeGreaterThan(0.9);
  });

  it('a lean costs agreement under the new rule, and costs it in both directions', () => {
    const cfg = withRule('exempt');
    const upright = bonus(bars(), cfg);
    expect(bonus(lean(bars(), 15), cfg)).toBeLessThan(upright - 0.03);
    expect(bonus(lean(bars(), -15), cfg)).toBeLessThan(upright - 0.03);
    // under the old rule the free pairs hid it
    expect(Math.abs(bonus(lean(bars(), 15), withRule('paired')) - bonus(bars(), withRule('paired')))).toBeLessThan(0.02);
  });

  it('x ↔ y symmetry: horizontal bars earn what upright bars earn', () => {
    const cfg = withRule('exempt');
    const f = bars();
    const h = new Float64Array(f.length);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      h.set([f[b + 1]!, f[b]!, f[b + 3]!, f[b + 2]!], b);
    }
    expect(bonus(h, cfg)).toBeCloseTo(bonus(f, cfg), 3);
  });
});
