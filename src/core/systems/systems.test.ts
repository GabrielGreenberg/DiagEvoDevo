// src/core/systems/systems.test.ts — adversarial tests for representational systems + the census.
// Invariants under attack:
//   • termsOf sums EXACTLY to the total under every preset and with every optional term on.
//   • Extraction reads the textbook systems correctly (bars: values ↔ length/upper y/|rise|
//     proportional, order ↔ x, tilt vertical, baseline held) and is EXCHANGE-INVARIANT: swapping a
//     segment's stored endpoints (invisible to the score) cannot change the extracted system.
//   • Mirrored bars read as values ↔ lower y REVERSED (direction is tracked, not discarded).
//   • Census accounting identities: win rates sum to 1, mean ranks to n(n+1)/2, and each rival's
//     term gaps sum to its total gap (so the separation report explains the whole gap).
//   • Census is deterministic and rejects an unknown baseline.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { segBase, N_SEGMENTS, seedToFigure } from '../figure';
import { scoreExact } from '../score';
import { termsOf } from '../terms';
import { applyScoringValues, SCORING_PRESETS, completeValues } from '../../scoringOptions';
import { BUILTIN_SYSTEMS, getSystem } from './builtins';
import { extractParts } from './extract';
import { describeConstant, describeCorrespondence } from './describe';
import { runCensus, defaultSeeds, distinctiveReadings } from './census';

const everythingOn: Config = applyScoringValues(
  config,
  completeValues({ visibleRuler: true, constantBaseline: true, countLooks: true }),
);

describe('termsOf', () => {
  it('sums exactly to the total for every built-in, random figures, every preset + everything on', () => {
    const cfgs = [...SCORING_PRESETS.map((p) => applyScoringValues(config, p.values)), everythingOn];
    for (const cfg of cfgs)
      for (const seed of [1, 13]) {
        const data = seedToDataSet(seed);
        const figs = [...BUILTIN_SYSTEMS.map((s) => s.realize(data, cfg)), seedToFigure(seed, cfg)];
        for (const f of figs) {
          const bd = scoreExact(f, data, cfg);
          expect(termsOf(bd).reduce((a, t) => a + t.value, 0)).toBeCloseTo(bd.total, 10);
        }
      }
  });
});

describe('extraction', () => {
  const data = seedToDataSet(config.seeds.data);

  it('reads the bar chart as the textbook system', () => {
    const bars = getSystem('bars')!;
    const values = bars.correspondences.filter((c) => c.relation === 'sales');
    const order = bars.correspondences.filter((c) => c.relation === 'order');
    expect(values.length).toBe(1);
    expect(values[0]!.strength).toBe('ratio');
    expect(values[0]!.direction).toBe(1);
    expect(values[0]!.readings).toEqual(expect.arrayContaining(['page.displacement.magnitude', 'frame.hi.projPerp']));
    expect(order.length).toBe(1);
    expect(order[0]!.readings).toEqual(expect.arrayContaining(['frame.lo.projPar', 'frame.hi.projPar', 'frame.midpoint.projPar']));
    const consts = bars.constants.map((c) => describeConstant(c));
    expect(consts).toContain('tilt held vertical');
    expect(consts.some((c) => c.includes('lower y') && c.endsWith('at 0'))).toBe(true);
  });

  it('mirrored bars: values via lower y, REVERSED', () => {
    const m = getSystem('mirrored-bars')!;
    const lowerY = m.correspondences.find((c) => c.readings.includes('frame.lo.projPerp'))!;
    expect(lowerY.relation).toBe('sales');
    expect(lowerY.direction).toBe(-1);
    expect(describeCorrespondence(lowerY)).toMatch(/reversed/);
  });

  it('a dial carries values on the bearing and nothing on order', () => {
    const d = getSystem('dial')!;
    expect(d.correspondences.some((c) => c.relation === 'sales' && c.readings.includes('frame.midpoint.angle'))).toBe(true);
    expect(d.correspondences.some((c) => c.relation === 'order')).toBe(false);
  });

  it('is exchange-invariant: swapping stored endpoints never changes the extracted system', () => {
    for (const s of BUILTIN_SYSTEMS) {
      const f = s.realize(data, config);
      const g = Float64Array.from(f);
      for (let i = 0; i < N_SEGMENTS; i += 2) {
        const b = segBase(i);
        [g[b], g[b + 1], g[b + 2], g[b + 3]] = [f[b + 2]!, f[b + 3]!, f[b]!, f[b + 1]!];
      }
      const a = extractParts(f, data, config);
      const b2 = extractParts(g, data, config);
      const shape = (p: ReturnType<typeof extractParts>): unknown => ({
        c: p.correspondences.map((c) => [c.relation, [...c.readings].sort(), c.strength, c.direction]),
        k: p.constants.map((c) => [...c.readings].sort()),
        f: [...p.free].sort(),
      });
      expect(shape(b2), s.id).toEqual(shape(a));
    }
  });

  it('every reading lands in exactly one role (carries, constant or free) — nothing lost, nothing doubled', () => {
    for (const s of BUILTIN_SYSTEMS) {
      const carried = new Set(s.correspondences.flatMap((c) => c.readings));
      const constant = s.constants.flatMap((c) => c.readings);
      for (const id of constant) expect(carried.has(id), `${s.id}: ${id}`).toBe(false);
      for (const id of s.free) expect(carried.has(id) || constant.includes(id), `${s.id}: ${id}`).toBe(false);
      expect(carried.size + constant.length + s.free.length).toBe(14);
    }
  });
});

describe('census', () => {
  const opts = { systems: BUILTIN_SYSTEMS, baselineId: 'bars', dataSeeds: defaultSeeds(8), cfg: config };

  it('accounting identities hold: wins sum to 1, ranks to n(n+1)/2, term gaps sum to the total gap', () => {
    const rep = runCensus(opts);
    const n = BUILTIN_SYSTEMS.length;
    expect(rep.ranking.reduce((a, r) => a + r.winRate, 0)).toBeCloseTo(1, 12);
    expect(rep.ranking.reduce((a, r) => a + r.meanRank, 0)).toBeCloseTo((n * (n + 1)) / 2, 9);
    for (let i = 1; i < rep.ranking.length; i++) expect(rep.ranking[i - 1]!.mean).toBeGreaterThanOrEqual(rep.ranking[i]!.mean);
    for (const s of rep.separation) expect(s.terms.reduce((a, t) => a + t.gap, 0)).toBeCloseTo(s.totalGap, 9);
    expect(rep.separation.find((s) => s.rivalId === 'bars')).toBeUndefined();
  });

  it('is deterministic, and a baseline compared with an identical twin shows no gap at all', () => {
    expect(runCensus(opts)).toEqual(runCensus(opts));
    const bars = getSystem('bars')!;
    const twin = { ...bars, id: 'twin', name: 'Twin', realize: bars.realize };
    const rep = runCensus({ ...opts, systems: [bars, twin] });
    expect(rep.separation[0]!.totalGap).toBe(0);
    expect(rep.separation[0]!.terms).toEqual([]);
    expect(distinctiveReadings(rep)).toEqual([]);
  });

  it('rejects an unknown baseline and an empty system list', () => {
    expect(() => runCensus({ ...opts, baselineId: 'nope' })).toThrow(/baseline/);
    expect(() => runCensus({ ...opts, systems: [] })).toThrow(/no systems/);
  });
});
