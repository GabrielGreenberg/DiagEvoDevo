// Adversarial tests for Sandbox constraints (core/systems/constraints.ts) and the projected Relax
// they drive (optim/session.ts `project`, optim/competition.ts `constraints`).
//
// Invariants attacked:
//   • HOLDING — from a random figure, a bar-chart constraint set produces exactly that: values ∝
//     length, label order along mid x, lower y at the fixed level, tilt still; a figure that already
//     satisfies its constraints is left (nearly) where it is (free scales are fitted, not imposed).
//   • ROLES — reversed values run the other way; a fixed scale is the scale; a reading that can't be
//     negative can't carry values reversed; constraints on switched-off readings are skipped.
//   • SYSTEMS — "use this figure's system" reproduces the bar chart's own system as constraints.
//   • RELAX — every figure a constrained Relax yields still satisfies the constraints, and the score
//     improves; an empty constraint list changes nothing.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { frameFromConfig, pageFromConfig } from '../frame';
import { allCarriers, carriers } from '../measurements/registry';
import { getRecipe, randomFigure } from '../recipes';
import { scoreExact } from '../score';
import { competitorSteps } from '../../optim/competition';
import { extractParts } from './extract';
import { constraintsFromParts, constraintSpec, holdConstraints, isUsable, levelFromDisplay, type Constraint } from './constraints';

const LENGTH = 'page.displacement.magnitude';
const MID_X = 'frame.midpoint.projPar';
const LOWER_Y = 'frame.lo.projPerp';
const UPPER_Y = 'frame.hi.projPerp';
const TILT = 'page.displacement.angle';
const data = seedToDataSet(config.seeds.data);
const read = (id: string, f: Float64Array, cfg: Config = config): Float64Array =>
  allCarriers(cfg).find((c) => c.id === id)!.measurement.extract(f, frameFromConfig(cfg), pageFromConfig(cfg));
// Largest gap (page units) between a reading and its best proportional fit to the values. Holding is
// a least-squares correction measured in the score's own "same number" tolerance σ_eq (with a weak
// anchor to the edited figure, and floor-sized marks), so readings land within a fraction of σ_eq of
// their targets — not exactly on them. UNIT = σ_eq/2 (2.5 units on a ~200-unit page).
const offRatio = (r: ArrayLike<number>, v: ArrayLike<number>): number => {
  let num = 0;
  let den = 0;
  for (let i = 0; i < v.length; i++) { num += r[i]! * v[i]!; den += v[i]! * v[i]!; }
  const k = num / den;
  let worst = 0;
  for (let i = 0; i < v.length; i++) worst = Math.max(worst, Math.abs(r[i]! - k * v[i]!));
  return k > 0 ? worst : Infinity;
};
const UNIT = config.bonuses.coincidence.sigmaEqLen / 2;
const ordered = (r: Float64Array, dir = 1): boolean => {
  for (let i = 1; i < r.length; i++) if (dir * (r[i]! - r[i - 1]!) <= 0) return false;
  return true;
};
const BARS: Constraint[] = [
  { reading: LENGTH, role: 'values' },
  { reading: MID_X, role: 'order' },
  { reading: LOWER_Y, role: 'still', level: 0 },
  { reading: TILT, role: 'still' },
];

describe('constraints: holding', () => {
  it('turns a random figure into the bar chart its constraints describe', () => {
    for (const seed of [3, 7, 11]) {
      const r = holdConstraints(BARS, randomFigure(seed, config), data, config);
      expect(r.worst).toBeLessThanOrEqual(1);
      expect(offRatio(read(LENGTH, r.figure), data.values)).toBeLessThan(UNIT);
      expect(ordered(read(MID_X, r.figure))).toBe(true);
      for (const y of read(LOWER_Y, r.figure)) expect(Math.abs(y)).toBeLessThan(UNIT);
      const t = read(TILT, r.figure);
      expect(Math.max(...t) - Math.min(...t)).toBeLessThan(0.05);
    }
  });

  it('leaves a figure that already satisfies its constraints where it is (free scale fitted)', () => {
    const bars = getRecipe('bars')!.build(data, config);
    const r = holdConstraints([{ reading: UPPER_Y, role: 'values' }, { reading: MID_X, role: 'order' }], bars, data, config);
    let maxMove = 0;
    for (let i = 0; i < bars.length; i++) maxMove = Math.max(maxMove, Math.abs(r.figure[i]! - bars[i]!));
    expect(maxMove).toBeLessThan(UNIT); // page is ~200 wide: only the floor-sized bars nudge
  });

  it('reversed values run the other way; a fixed scale is the scale; fixed levels are honoured', () => {
    const rev = holdConstraints([{ reading: UPPER_Y, role: 'values-reversed' }, { reading: MID_X, role: 'order' }], randomFigure(5, config), data, config);
    const u = read(UPPER_Y, rev.figure);
    const v = data.values;
    for (let i = 0; i < v.length; i++) for (let j = 0; j < v.length; j++) if (v[i]! > v[j]! + 1e-9) expect(u[i]!).toBeLessThan(u[j]! + UNIT);
    expect(u[v.indexOf(Math.max(...v))]!).toBeLessThan(u[v.indexOf(Math.min(...v))]! - 10);
    const k = 0.37;
    const fixed = holdConstraints([{ reading: LENGTH, role: 'values', scale: k }, { reading: MID_X, role: 'order' }], randomFigure(5, config), data, config);
    const L = read(LENGTH, fixed.figure);
    for (let i = 0; i < v.length; i++) expect(L[i]! / v[i]!).toBeCloseTo(k, 1);
    const tilt = holdConstraints([{ reading: TILT, role: 'still', level: levelFromDisplay(carriers(config).find((c) => c.id === TILT)!, 90) }], randomFigure(5, config), data, config);
    const t = read(TILT, tilt.figure);
    // vertical: the axial tilt lives on the doubled circle, so 90° physical = π (mod 2π)
    for (const x of t) expect(Math.abs(Math.cos(x / 2))).toBeLessThan(0.05);
  });

  it('refuses impossible roles and skips readings that are switched off', () => {
    expect(isUsable({ reading: LENGTH, role: 'values-reversed' }, config)).toBe(false);
    expect(isUsable({ reading: UPPER_Y, role: 'values-reversed' }, config)).toBe(true);
    const off: Config = { ...config, carriers: { disabled: [...config.carriers.disabled, LENGTH] } };
    expect(isUsable({ reading: LENGTH, role: 'values' }, off)).toBe(false);
    expect(constraintSpec([{ reading: LENGTH, role: 'values' }], randomFigure(2, off), data, off).correspondences).toHaveLength(0);
    const f = randomFigure(2, config);
    expect(holdConstraints([], f, data, config).figure).toBe(f);
  });
});

describe('constraints: systems and relax', () => {
  it('"use this figure\'s system" on bars gives values, order and still constraints', () => {
    const bars = getRecipe('bars')!.build(data, config);
    const cs = constraintsFromParts(extractParts(bars, data, config));
    expect(cs.some((k) => k.role === 'values')).toBe(true);
    expect(cs.some((k) => k.role === 'order')).toBe(true);
    expect(cs.some((k) => k.role === 'still')).toBe(true);
    expect(holdConstraints(cs, bars, data, config).worst).toBeLessThanOrEqual(1);
  });

  it('a constrained Relax keeps every constraint at every step and improves the score', () => {
    const cs: Constraint[] = [{ reading: LENGTH, role: 'values' }, { reading: MID_X, role: 'order' }];
    const start = holdConstraints(cs, randomFigure(3, config), data, config).figure;
    const before = scoreExact(start, data, config).total;
    const g = competitorSteps({ id: 0, figureSeed: 1, dataSeed: data.seed, maxSteps: 60, cfg: config, start: Array.from(start), constraints: cs }, 20);
    let r = g.next();
    for (;;) {
      const f = Float64Array.from(r.value.figure);
      expect(offRatio(read(LENGTH, f), data.values)).toBeLessThan(UNIT);
      expect(ordered(read(MID_X, f))).toBe(true);
      if (r.done) break;
      r = g.next();
    }
    expect(r.value.total).toBeGreaterThan(before);
  }, 120_000);
});
