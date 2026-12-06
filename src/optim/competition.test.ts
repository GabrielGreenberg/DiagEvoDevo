// src/optim/competition.test.ts — adversarial tests for the Competition core.
//   • TopN keeps exactly the best n, sorted, refuses NaN/±∞, keeps the earlier arrival on ties,
//     and is order-independent in WHAT it keeps (any arrival order → same kept totals).
//   • competitorSteps is deterministic, its final update is flagged done, and the reported total
//     is the exact score of the reported figure (a tile can never show a number its figure lacks).
//   • The persisted record rejects garbage and malformed entries.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { config } from '../config';
import { seedToDataSet } from '../core/data';
import { scoreExact } from '../core/score';
import { TopN, competitorSteps, competitorCfg, type CompetitionEntry } from './competition';
import { loadCompetition, saveCompetition } from '../persistence/competition';

const e = (total: number, seed = 0): CompetitionEntry => ({ figureSeed: seed, dataSeed: 1, total, steps: 1, figure: new Array(48).fill(0) });

describe('TopN', () => {
  it('keeps the best n in descending order and refuses non-finite totals', () => {
    const t = new TopN(3);
    for (const x of [0.2, NaN, 0.9, Infinity, 0.5, -Infinity, 0.1, 0.7]) t.offer(e(x));
    expect(t.entries().map((x) => x.total)).toEqual([0.9, 0.7, 0.5]);
    expect(t.floor).toBe(0.5);
  });
  it('ties keep the earlier arrival; a tie with the floor is not admitted', () => {
    const t = new TopN(2);
    t.offer(e(1, 1));
    t.offer(e(1, 2));
    expect(t.offer(e(1, 3))).toBe(false);
    expect(t.entries().map((x) => x.figureSeed)).toEqual([1, 2]);
  });
  it('what is kept does not depend on arrival order', () => {
    const xs = Array.from({ length: 40 }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 % 1);
    const a = new TopN(7);
    const b = new TopN(7);
    xs.forEach((x) => a.offer(e(x)));
    [...xs].reverse().forEach((x) => b.offer(e(x)));
    expect(a.entries().map((x) => x.total)).toEqual(b.entries().map((x) => x.total));
    expect(a.entries().map((x) => x.total)).toEqual([...xs].sort((p, q) => q - p).slice(0, 7));
  });
  it('n = 0 keeps nothing', () => {
    const t = new TopN(0);
    expect(t.offer(e(5))).toBe(false);
    expect(t.entries()).toEqual([]);
  });
});

describe('competitorSteps', () => {
  const job = { id: 7, figureSeed: 3, dataSeed: 2, maxSteps: 6, cfg: config };
  const drain = () => {
    const it = competitorSteps(job, 2);
    const ups = [];
    for (;;) {
      const r = it.next();
      if (r.done) return { ups, last: r.value };
      ups.push(r.value);
    }
  };

  it('is deterministic, runs single-trajectory to the cap, and its final update is done', () => {
    const a = drain();
    const b = drain();
    expect(a).toEqual(b);
    expect(a.last.done).toBe(true);
    expect(a.ups.every((u) => !u.done)).toBe(true);
    expect(a.last.steps).toBeLessThanOrEqual(6);
    expect(competitorCfg(config, 6).evolve.populationSize).toBe(1);
    expect(competitorCfg(config, 6).evolve.maxRestarts).toBe(0);
  });

  it('the reported total is the exact score of the reported figure', () => {
    const { last } = drain();
    const bd = scoreExact(Float64Array.from(last.figure), seedToDataSet(2), competitorCfg(config, 6));
    expect(last.total).toBeCloseTo(bd.total, 12);
  });
});

describe('persisted competition record', () => {
  const m = new Map<string, string>();
  beforeAll(() =>
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    }),
  );
  afterAll(() => vi.unstubAllGlobals());

  it('round-trips, drops malformed entries, and loads garbage as null', () => {
    saveCompetition({ dataSeed: 1, signature: 'x', keep: 2, nextSeed: 5, finished: 4, entries: [e(1), { ...e(2), figure: [1, 2] }, { ...e(NaN) }] });
    const r = loadCompetition()!;
    expect(r.entries.length).toBe(1);
    expect(r.nextSeed).toBe(5);
    m.set('diagram-evolver:competition', '{not json');
    expect(loadCompetition()).toBeNull();
    m.set('diagram-evolver:competition', JSON.stringify({ dataSeed: 'a' }));
    expect(loadCompetition()).toBeNull();
  });
});
