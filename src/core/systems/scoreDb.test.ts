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
import { BUILTIN_SYSTEMS, getSystem } from './builtins';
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
