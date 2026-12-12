// Adversarial tests for the weight sweep (core/systems/sweep.ts) and the weight-set helpers it
// feeds (src/weightSets.ts).
//
// Invariants attacked:
//   • EXACTNESS — a margin row reproduces the difference of the two systems' recombined totals
//     under ANY linear weights (it is the same affine function, folded differently).
//   • RANGES — each weight's range is exact: just inside, every current win holds; just outside an
//     interior end, one is lost.
//   • LEARNING — already winning ⇒ unchanged; known analytic optima are found; the result is never
//     outside its bounds; no feasible point in the box is nearer than the answer; infeasible
//     problems return a compromise, never throw.
//   • WEIGHT SETS — exactly the weights with a panel option are learnable; snapping lands on the
//     panel's steps; writing learned weights into values and composing the setup gives them back.

import { describe, it, expect } from 'vitest';
import { config } from '../../config';
import { mulberry32 } from '../rng';
import { applyScoringValues, defaultScoringValues } from '../../scoringOptions';
import { boundsOf, learnableWeights, representable, valuesWithWeights } from '../../weightSets';
import { LINEAR_KEYS, emptyDb, linearWeights, recombine, structuralSignature, withLinearWeights, type RawTerms, type ScoreDbData } from './scoreDb';
import { learnWeights, marginOf, marginRows, summarize, weightRanges, type MarginRow } from './sweep';

const LEARN = ['bonus:coincidence', 'pen:spuriousness', 'pen:offPageInk'];

/** A synthetic database: random raw terms for `systems` × `seeds` under the default setup. */
function synthDb(systems: string[], seeds: number[], seed = 1): ScoreDbData {
  const rnd = mulberry32(seed);
  const db = emptyDb();
  const entries: Record<string, Record<string, RawTerms>> = {};
  for (const s of systems)
    for (const d of seeds)
      (entries[s] ??= {})[d] = {
        rel: { sales: rnd(), order: rnd() },
        raw: Object.fromEntries(LINEAR_KEYS.map((k) => [k, rnd()])),
      };
  db.setups[structuralSignature(config)] = { signature: structuralSignature(config), createdAt: 0, entries };
  return db;
}

describe('sweep: margins and ranges', () => {
  const systems = ['a', 'b', 'c', 'd'];
  const seeds = [1, 2, 3, 4, 5];
  const db = synthDb(systems, seeds);
  const rows = marginRows(db, config, 'a', systems, seeds, LEARN);

  it('one row per (dataset, rival), never against itself, missing cells skipped', () => {
    expect(rows).toHaveLength(seeds.length * 3);
    expect(rows.every((r) => r.rivalId !== 'a')).toBe(true);
    const holed = synthDb(systems, seeds);
    delete holed.setups[structuralSignature(config)]!.entries['b']![3];
    expect(marginRows(holed, config, 'a', systems, seeds, LEARN)).toHaveLength(seeds.length * 3 - 1);
    expect(marginRows(emptyDb(), config, 'a', systems, seeds, LEARN)).toEqual([]);
  });

  it('a margin row equals the difference of recombined totals under any weights', () => {
    const rnd = mulberry32(9);
    const t = db.setups[structuralSignature(config)]!.entries;
    for (let trial = 0; trial < 20; trial++) {
      const w = Object.fromEntries(LEARN.map((k) => [k, 2 * rnd()]));
      const full = { ...linearWeights(config), ...w };
      for (const r of rows) expect(marginOf(r, w)).toBeCloseTo(recombine(t['a']![r.seed]!, full) - recombine(t[r.rivalId]![r.seed]!, full), 12);
    }
  });

  it('ranges are exact: wins hold just inside, one is lost just outside an interior end', () => {
    const w = { ...linearWeights(config) };
    const bounds = Object.fromEntries(LEARN.map((k) => [k, [0, 50] as const]));
    const ranges = weightRanges(rows, w, bounds);
    const winsNow = rows.filter((r) => marginOf(r, w) > 0);
    for (const k of LEARN) {
      const { lo, hi } = ranges[k]!;
      expect(lo).toBeLessThanOrEqual(w[k]!);
      expect(hi).toBeGreaterThanOrEqual(w[k]!);
      for (const x of [lo + 1e-9, hi - 1e-9]) for (const r of winsNow) expect(marginOf(r, { ...w, [k]: x })).toBeGreaterThan(-1e-12);
      if (lo > 0) expect(winsNow.some((r) => marginOf(r, { ...w, [k]: lo - 1e-6 }) <= 0)).toBe(true);
      if (hi < 50) expect(winsNow.some((r) => marginOf(r, { ...w, [k]: hi + 1e-6 }) <= 0)).toBe(true);
    }
  });

  it('summary counts a dataset as won only when every rival is beaten', () => {
    const mk = (seed: number, rivalId: string, c: number): MarginRow => ({ seed, rivalId, c, a: {} });
    const s = summarize([mk(1, 'b', 0.1), mk(1, 'c', -0.1), mk(2, 'b', 0.2), mk(2, 'c', 0.3)], {});
    expect(s.datasets).toBe(2);
    expect(s.wins).toBe(1);
    expect(s.minMargin).toBeCloseTo(-0.1);
    expect(s.worstRivalId).toBe('c');
    expect(s.lossesTo).toEqual({ c: 1 });
  });
});

describe('sweep: learning the nearest weights that make a system win', () => {
  const opts = config.systems.sweep;
  const row = (c: number, a: Record<string, number>, seed = 1, rivalId = 'r'): MarginRow => ({ seed, rivalId, c, a });

  it('rows met everywhere in the box change nothing (they are pruned, exactly)', () => {
    const b = { x: [0, 5] as [number, number], y: [0, 5] as [number, number] };
    const binding = [row(-1, { x: 1, y: 1 }), row(-0.5, { x: 2, y: -1 })];
    const slack = Array.from({ length: 2000 }, (_, i) => row(1 + i, { x: 0.1, y: -0.1 }, i));
    const a = learnWeights(binding, { x: 0, y: 0 }, b, opts);
    const c = learnWeights([...slack, ...binding], { x: 0, y: 0 }, b, opts);
    expect(c.x).toBe(a.x);
    expect(c.y).toBe(a.y);
  });

  it('already winning everywhere: the weights come back unchanged', () => {
    const w0 = { x: 0.3, y: 0.7 };
    const w = learnWeights([row(0.5, { x: 1, y: -1 })], w0, { x: [0, 1], y: [0, 1] }, opts);
    expect(w.x).toBeCloseTo(0.3, 9);
    expect(w.y).toBeCloseTo(0.7, 9);
  });

  it('finds the analytic nearest point (one constraint, one and two weights)', () => {
    const m = opts.margin;
    const one = learnWeights([row(-1, { x: 1 })], { x: 0 }, { x: [0, 5] }, opts);
    expect(one.x).toBeCloseTo(1 + m, 3);
    const two = learnWeights([row(-1, { x: 1, y: 1 })], { x: 0, y: 0 }, { x: [0, 5], y: [0, 5] }, opts);
    expect(two.x).toBeCloseTo((1 + m) / 2, 3);
    expect(two.y).toBeCloseTo((1 + m) / 2, 3);
    // distance is measured in bound widths: a narrow-range weight moves less (Lagrange:
    // x / 0.2² = y / 5², x + y = 1 + m)
    const narrow = learnWeights([row(-1, { x: 1, y: 1 })], { x: 0, y: 0 }, { x: [0, 0.2], y: [0, 5] }, opts);
    expect(narrow.x).toBeCloseTo(((1 + m) * 0.04) / 25.04, 4);
    expect(narrow.y).toBeCloseTo(((1 + m) * 25) / 25.04, 3);
    // a bound that binds: x starts at its cap 0.3 and would rise; y makes up the rest
    const capped = learnWeights([row(-1, { x: 1, y: 1 })], { x: 0.3, y: 0 }, { x: [0, 0.3], y: [0, 10] }, opts);
    expect(capped.x).toBeCloseTo(0.3, 9);
    expect(capped.y).toBeCloseTo(1 + m - 0.3, 3);
  });

  it('stays in bounds, and no feasible point in the box is nearer (random problems)', () => {
    const rnd = mulberry32(4);
    let checked = 0;
    for (let trial = 0; trial < 24; trial++) {
      const keys = ['x', 'y', 'z'];
      const bounds = Object.fromEntries(keys.map((k) => [k, [0, 1 + 2 * rnd()] as const]));
      const w0 = Object.fromEntries(keys.map((k) => [k, rnd() * bounds[k]![1]]));
      const rows = Array.from({ length: 12 }, (_, i) => row(rnd() - 0.6, Object.fromEntries(keys.map((k) => [k, 2 * rnd() - 0.5])), i));
      const w = learnWeights(rows, w0, bounds, opts);
      for (const k of keys) {
        expect(w[k]!).toBeGreaterThanOrEqual(bounds[k]![0]);
        expect(w[k]!).toBeLessThanOrEqual(bounds[k]![1]);
      }
      const dist = (v: Record<string, number>): number => keys.reduce((s, k) => s + ((v[k]! - w0[k]!) / bounds[k]![1]) ** 2, 0);
      const feasible = (v: Record<string, number>): boolean => rows.every((r) => marginOf(r, v) >= opts.margin);
      if (!feasible(w)) continue; // infeasible in the box: bounds (checked above) are all it owes
      for (let s = 0; s < 3000; s++) {
        const v = Object.fromEntries(keys.map((k) => [k, rnd() * bounds[k]![1]]));
        if (feasible(v)) expect(dist(v)).toBeGreaterThanOrEqual(dist(w) - 1e-3);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(2); // the optimality check must actually run
  });

  it('an impossible end returns a compromise inside the bounds', () => {
    const w = learnWeights([row(-1, { x: 1 }, 1), row(-1, { x: -1 }, 2)], { x: 0.5 }, { x: [0, 1] }, opts);
    expect(w.x).toBeGreaterThanOrEqual(0);
    expect(w.x).toBeLessThanOrEqual(1);
    // least squared shortfall balances the two margins (x = 0), pulled only slightly toward 0.5
    expect(w.x).toBeLessThan(0.01);
  });
});

describe('weight sets from learned weights', () => {
  const ls = learnableWeights(LINEAR_KEYS);

  it('exactly the weights with a panel option are learnable', () => {
    expect(ls.map((l) => l.key).sort()).toEqual(['bonus:coincidence', 'bonus:inkedFraction', 'pen:frozenDof', 'pen:offPageInk', 'pen:spuriousness']);
    expect(ls.some((l) => l.key === 'pen:economy')).toBe(false);
    for (const [, [lo, hi]] of Object.entries(boundsOf(ls))) expect(hi).toBeGreaterThan(lo);
  });

  it('snaps to the panel: below half the minimum is off, otherwise the nearest step in range', () => {
    const w = representable({ 'bonus:coincidence': 0.01, 'pen:spuriousness': 0.537, 'pen:offPageInk': 99 }, ls);
    expect(w['bonus:coincidence']).toBe(0);
    expect(w['pen:spuriousness']).toBeCloseTo(0.55, 12);
    expect(w['pen:offPageInk']).toBe(ls.find((l) => l.key === 'pen:offPageInk')!.max);
  });

  it('learned weights written into values compose back into the same weights', () => {
    const target = representable({ 'bonus:coincidence': 0, 'bonus:inkedFraction': 0.35, 'pen:spuriousness': 1.2, 'pen:frozenDof': 0.4, 'pen:offPageInk': 0.75 }, ls);
    const values = valuesWithWeights(defaultScoringValues(), target, ls);
    const got = linearWeights(applyScoringValues(config, values));
    for (const l of ls) expect(got[l.key]).toBeCloseTo(target[l.key]!, 12);
    expect(got['pen:economy']).toBe(linearWeights(config)['pen:economy']);
    // and equals composing the weights straight into the config
    expect(linearWeights(withLinearWeights(config, target))).toEqual({ ...linearWeights(config), ...target });
  });

  it('learning knobs do not change what a score means', () => {
    const tweaked = { ...config, systems: { ...config.systems, sweep: { ...config.systems.sweep, margin: 0.5 } } };
    expect(structuralSignature(tweaked)).toBe(structuralSignature(config));
  });
});
