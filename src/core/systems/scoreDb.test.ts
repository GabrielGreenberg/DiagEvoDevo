// src/core/systems/scoreDb.test.ts — adversarial tests for the system score database.
// Invariants under attack:
//   • LINEARITY: for every system, dataset and scoring preset, and for random linear weights
//     (zeros included), recombining the stored raw terms equals a fresh scoreExact total under
//     those weights. This is what licenses instant re-ranking without re-scoring.
//   • SIGNATURE: linear weights, the optimizer, annealing and the UI do not change the structural
//     signature; a structural change (rung weight, tolerance, a reading switched off) does.
//   • FILL only computes what is missing (the database only grows) and is deterministic.
//   • RANK: win rates over the common datasets sum to 1; a weight change that should flip an
//     order flips it; systems without entries are left out.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { mulberry32 } from '../rng';
import { scoreExact } from '../score';
import { applyScoringValues, SCORING_PRESETS, completeValues } from '../../scoringOptions';
import { termsOf, termsOfRaw } from '../terms';
import { BUILTIN_SYSTEMS, getSystem } from './builtins';
import { censusFromDb, runCensus } from './census';
import { familyCfg } from './database';
import {
  LINEAR_KEYS,
  emptyDb,
  fillSteps,
  linearWeights,
  missing,
  rank,
  rawTermsFor,
  recombine,
  structuralSignature,
  withLinearWeights,
  halfWidth95,
  t975,
} from './scoreDb';

const everythingOn: Config = applyScoringValues(
  config,
  completeValues({ visibleRuler: true, constantBaseline: true, countLooks: true }),
);
const drain = (g: Generator<unknown, void, void>): void => {
  for (let r = g.next(); !r.done; r = g.next());
};

describe('linearity: stored raw terms recombine to the exact total', () => {
  it('every built-in × 2 datasets × every preset (+ everything on) × 6 random weight vectors', () => {
    const rng = mulberry32(42);
    const cfgs = [...SCORING_PRESETS.map((p) => applyScoringValues(config, p.values)), everythingOn];
    for (const cfg of cfgs)
      for (const seed of [3, 17]) {
        const d = seedToDataSet(seed, cfg);
        for (const s of BUILTIN_SYSTEMS) {
          const fig = s.realize(d, cfg);
          const raw = rawTermsFor(fig, d, cfg);
          const ws = [linearWeights(cfg), ...Array.from({ length: 5 }, () => Object.fromEntries(LINEAR_KEYS.map((k) => [k, rng() < 0.3 ? 0 : rng() * 2])))];
          for (const w of ws) {
            const exact = scoreExact(fig, d, withLinearWeights(cfg, w)).total;
            expect(recombine(raw, w), `${s.id} seed ${seed}`).toBeCloseTo(exact, 9);
          }
        }
      }
  });
});

describe('structural signature', () => {
  const sig = structuralSignature(config);
  it('ignores linear weights, the optimizer, annealing, seeds and the UI', () => {
    expect(structuralSignature(withLinearWeights(config, { 'bonus:coincidence': 0, 'pen:offPageInk': 3 }))).toBe(sig);
    expect(structuralSignature({ ...config, anneal: { ...config.anneal, enabled: !config.anneal.enabled } })).toBe(sig);
    expect(structuralSignature({ ...config, converge: { ...config.converge, maxSteps: 7 } })).toBe(sig);
    expect(structuralSignature({ ...config, seeds: { ...config.seeds, data: 99 } })).toBe(sig);
    expect(structuralSignature({ ...config, systems: { ...config.systems, censusDatasets: 3 } })).toBe(sig);
  });
  it('changes with anything structural', () => {
    expect(structuralSignature({ ...config, weights: { ...config.weights, w_ord: config.weights.w_ord + 0.1 } })).not.toBe(sig);
    expect(structuralSignature({ ...config, bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, sigmaEqLen: 7 } } })).not.toBe(sig);
    expect(structuralSignature({ ...config, carriers: { ...config.carriers, disabled: ['frame.lo.magnitude'] } })).not.toBe(sig);
  });
});

describe('fill and rank', () => {
  const systems = BUILTIN_SYSTEMS.filter((s) => ['bars', 'dot-plot', 'spokes'].includes(s.id));
  const seeds = [1, 2, 3, 4];

  it('fills only what is missing; a second fill computes nothing; refill is deterministic', () => {
    const db = emptyDb();
    drain(fillSteps(db, config, systems, seeds.slice(0, 2)));
    expect(missing(db, config, systems, seeds).length).toBe(systems.length * 2);
    let n = 0;
    for (const _ of fillSteps(db, config, systems, seeds)) n++;
    expect(n).toBe(systems.length * 2);
    expect(missing(db, config, systems, seeds).length).toBe(0);
    const again = emptyDb();
    drain(fillSteps(again, config, systems, seeds));
    expect(JSON.parse(JSON.stringify(again.setups))[structuralSignature(config)].entries).toEqual(
      JSON.parse(JSON.stringify(db.setups))[structuralSignature(config)].entries,
    );
  });

  it('ranks with win rates summing to 1, and equals the census means', () => {
    const db = emptyDb();
    drain(fillSteps(db, config, systems, seeds));
    const rows = rank(db, config, systems, seeds);
    expect(rows.map((r) => r.systemId)[0]).toBe('bars');
    expect(rows.reduce((a, r) => a + r.winRate, 0)).toBeCloseTo(1, 12);
    for (const r of rows) {
      const s = getSystem(r.systemId)!;
      const direct = seeds.map((seed) => scoreExact(s.realize(seedToDataSet(seed), config), seedToDataSet(seed), config).total);
      expect(r.mean).toBeCloseTo(direct.reduce((a, b) => a + b, 0) / direct.length, 9);
    }
  });

  it('re-ranks instantly under new linear weights (a huge agreement bonus reorders without rescoring)', () => {
    const db = emptyDb();
    drain(fillSteps(db, config, systems, seeds));
    const base = rank(db, config, systems, seeds).map((r) => r.mean);
    const heavy = rank(db, config, systems, seeds, { ...linearWeights(config), 'bonus:coincidence': 50 }).map((r) => r.mean);
    expect(heavy).not.toEqual(base);
  });

  it('a structural setup with no table ranks nothing (never a stale answer)', () => {
    const db = emptyDb();
    drain(fillSteps(db, config, systems, seeds));
    const other: Config = { ...config, weights: { ...config.weights, w_int: config.weights.w_int * 2 } };
    expect(rank(db, other, systems, seeds)).toEqual([]);
  });
});

describe('rank: uncertainty of the mean and near-ties (Gabriel 2026-12-13: keep 10 datasets, show ±)', () => {
  // synthetic database: a system's total on a dataset is exactly its rel.sales entry
  const sys = (id: string) => ({ ...getSystem('bars')!, id, name: id });
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const dbOf = (totals: Record<string, number[]>) => {
    const db = emptyDb();
    const sig = structuralSignature(config);
    db.setups[sig] = { signature: sig, createdAt: 0, entries: {} };
    for (const [id, v] of Object.entries(totals))
      db.setups[sig]!.entries[id] = Object.fromEntries(seeds.map((s, i) => [s, { rel: { sales: v[i]! }, raw: {} }]));
    return db;
  };
  it('t quantiles and the half-width match the textbook (n = 10: t = 2.262)', () => {
    expect(t975(9)).toBe(2.262);
    expect(t975(1000)).toBe(1.96);
    expect(halfWidth95([1])).toBe(0);
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(halfWidth95(v)).toBeCloseTo((2.262 * Math.sqrt(55 / 6)) / Math.sqrt(10), 12);
  });
  it('a consistent lead far smaller than the spread is NOT a tie (pairing cancels dataset difficulty)', () => {
    const hard = seeds.map((s) => Math.sin(s) * 0.2); // big shared dataset effect
    const db = dbOf({ a: hard.map((x) => 1 + x + 0.01), b: hard.map((x) => 1 + x) });
    const rows = rank(db, config, [sys('a'), sys('b')], seeds);
    expect(rows.map((r) => r.systemId)).toEqual(['a', 'b']);
    expect(rows[0]!.pm).toBeGreaterThan(0.05); // each mean alone is uncertain…
    expect(rows[0]!.tiesNext).toBe(false); // …but a beats b on every dataset by 0.01
    expect(rows[1]!.tiesNext).toBe(false); // the last row ties nothing
  });
  it('a lead that flips sign across datasets IS a tie', () => {
    const noise = seeds.map((s) => (s % 2 ? 0.05 : -0.05));
    const db = dbOf({ a: seeds.map((_, i) => 1.001 + noise[i]!), b: seeds.map(() => 1) });
    const rows = rank(db, config, [sys('a'), sys('b')], seeds);
    expect(rows[0]!.systemId).toBe('a');
    expect(rows[0]!.tiesNext).toBe(true);
  });
});

// The Systems tab reports from the score database (Gabriel 2026-12-17): its term gaps and ranking
// must be the numbers a fresh census computes on the same setup, datasets and data family.
describe('census from the database equals the live census (one footing for both tabs)', () => {
  const systems = BUILTIN_SYSTEMS.filter((s) => ['bars', 'dot-plot', 'spokes'].includes(s.id));
  const seeds = [1, 2, 3];

  it('termsOfRaw equals termsOf key for key, under every preset and random weights (zeros included)', () => {
    const rnd = mulberry32(7);
    for (const preset of SCORING_PRESETS) {
      const cfg0 = applyScoringValues(config, completeValues(preset.values));
      for (let k = 0; k < 3; k++) {
        const w = Object.fromEntries(LINEAR_KEYS.map((key) => [key, rnd() < 0.3 ? 0 : 3 * rnd()]));
        const cfg = withLinearWeights(cfg0, w);
        for (const s of systems) {
          const d = seedToDataSet(2, cfg);
          const fig = s.realize(d, cfg);
          const fresh = new Map(termsOf(scoreExact(fig, d, cfg)).map((t) => [t.key, t.value]));
          const stored = termsOfRaw(rawTermsFor(fig, d, cfg), linearWeights(cfg));
          for (const t of stored) expect(t.value, `${preset.id} ${s.id} ${t.key}`).toBeCloseTo(fresh.get(t.key) ?? 0, 9);
          // nothing fresh is missing from the stored terms
          for (const [key, v] of fresh) if (Math.abs(v) > 1e-12) expect(stored.some((t) => t.key === key), key).toBe(true);
        }
      }
    }
  });

  for (const family of ['logUniform', 'spaced'] as const) {
    it(`censusFromDb matches runCensus on ranking and term gaps (${family} data)`, () => {
      const cfg = familyCfg(config, family);
      const db = emptyDb();
      drain(fillSteps(db, cfg, systems, seeds));
      const fromDb = censusFromDb(db, { systems, baselineId: 'bars', dataSeeds: seeds, cfg });
      const live = runCensus({ systems, baselineId: 'bars', dataSeeds: seeds, cfg });
      expect(fromDb.datasets).toBe(live.datasets);
      expect(fromDb.ranking.map((r) => r.systemId)).toEqual(live.ranking.map((r) => r.systemId));
      for (const r of fromDb.ranking) {
        const l = live.ranking.find((x) => x.systemId === r.systemId)!;
        expect(r.mean).toBeCloseTo(l.mean, 9);
        expect(r.sd).toBeCloseTo(l.sd, 9);
        expect(r.winRate).toBeCloseTo(l.winRate, 12);
        expect(r.meanRank).toBeCloseTo(l.meanRank, 12);
        expect(r.pm).toBeGreaterThan(0);
      }
      for (const sep of fromDb.separation) {
        const l = live.separation.find((x) => x.rivalId === sep.rivalId)!;
        expect(sep.totalGap).toBeCloseTo(l.totalGap, 9);
        // every term gap agrees, and the gaps add up to the total gap
        for (const t of l.terms) expect(sep.terms.find((x) => x.key === t.key)?.gap ?? 0, t.key).toBeCloseTo(t.gap, 9);
        expect(sep.terms.reduce((a, t) => a + t.gap, 0)).toBeCloseTo(sep.totalGap, 9);
      }
    });
  }

  it('the data family matters: the live census reads datasets in the cfg family', () => {
    const a = runCensus({ systems, baselineId: 'bars', dataSeeds: seeds, cfg: familyCfg(config, 'logUniform') });
    const b = runCensus({ systems, baselineId: 'bars', dataSeeds: seeds, cfg: familyCfg(config, 'spaced') });
    expect(a.ranking.map((r) => r.mean)).not.toEqual(b.ranking.map((r) => r.mean));
  });

  it('counts only datasets every system is scored on, and refuses when there are none', () => {
    const db = emptyDb();
    drain(fillSteps(db, config, systems, seeds));
    drain(fillSteps(db, config, systems.slice(0, 1), [4, 5])); // only bars has these
    expect(censusFromDb(db, { systems, baselineId: 'bars', dataSeeds: [...seeds, 4, 5], cfg: config }).datasets).toBe(3);
    expect(() => censusFromDb(emptyDb(), { systems, baselineId: 'bars', dataSeeds: seeds, cfg: config })).toThrow(/no dataset/);
    expect(() => censusFromDb(db, { systems, baselineId: 'nope', dataSeeds: seeds, cfg: config })).toThrow(/baseline/);
  });
});
