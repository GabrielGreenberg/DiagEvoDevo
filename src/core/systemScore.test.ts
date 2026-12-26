// src/core/systemScore.test.ts — adversarial gate for the SYSTEM score (config.strict) and the
// BASELINE ("carried at least once", Breakdown.relations[].carried), 2026-12-18.
//
// Everything here tries to make the System score pay for an imperfect answer, make the baseline
// count a near-miss, or make either leak into the Evolver score, and must fail:
//   • the Evolver score (strict off) is bit-identical to the pre-knob objective, tape included;
//   • under the System score a rung earns ≈ 1 at f ≥ pass + 0.01 and ≈ 0 at f ≤ pass − 0.01 (no
//     partial credit), so a one-swap order (τ = 0.97) or an affine near-miss (ratio 0.9) earns ~0;
//   • the baseline is the smooth OR over readings passing EVERY rung: ≥ each reading's pass, never
//     lowered by an extra reading, identical under both scores, 0 for a scribble, ≈ 2 for bars;
//   • storage round-trips the baseline (both packed forms), and recombine ignores it;
//   • rank() drops below-baseline systems, ranks by baseline on request, keeps unknown (old) ones;
//   • Value ≈ exact twins and a passing gradcheck under the System score.

import { describe, it, expect } from 'vitest';
import { val, type Value } from './autograd/engine';
import { gradcheckBuild } from './autograd/gradcheck';
import { config, type Config } from '../config';
import { seedToFigure, type Figure } from './figure';
import { scoreExact, scoreValue } from './score';
import { passMark, rungCredit, rungCreditValue } from './fidelity/rungs';
import { wellSeparatedData, goldenBarChart, valueScale } from './fixtures';
import { mulberry32 } from './rng';
import { scoreKindCfg, structuralSetups } from './systems/database';
import { baselineOf, emptyDb, rank, rawTermsOf, recombine, linearWeights, structuralSignature, type RawTerms, type ScoreDbData } from './systems/scoreDb';
import { pack, packColumns, unpack } from '../persistence/scoreDb';
import type { RepSystem } from './systems/system';

/** The column form as the bundle stores it: metadata through JSON, the bytes beside it. */
const viaColumns = (db: ScoreDbData): ScoreDbData => {
  const { meta, data } = packColumns(db);
  return unpack({ ...JSON.parse(JSON.stringify(meta)), data });
};

const data = wellSeparatedData();
const golden = goldenBarChart(data, { k: valueScale(data), spacing: 10, x0: 5 });
const leavesOf = (f: Figure): Value[] => Array.from(f, (x) => val(x));
const SYS: Config = scoreKindCfg(config, true);
const P = config.strict.pass;

describe('System score: the rung step', () => {
  it('defaults: the Evolver score; pass 0.98; a steep step', () => {
    expect(config.strict.on).toBe(false);
    expect(passMark(P + 0.01, config)).toBeGreaterThan(0.9999);
    expect(passMark(P - 0.01, config)).toBeLessThan(1e-4);
    expect(passMark(1, config)).toBeGreaterThan(0.999999);
  });

  it('no partial credit for near-misses the database actually produces', () => {
    expect(rungCredit(1 - 2 / 66, SYS)).toBeLessThan(1e-4); // ordinal: one swapped pair of 12
    expect(rungCredit(0.9, SYS)).toBeLessThan(1e-30); // ratio of an affine near-miss
    expect(rungCredit(0.999, SYS)).toBeGreaterThan(0.99999999);
  });

  it('the Evolver score passes the fidelity through untouched (same node)', () => {
    const f = val(0.7);
    expect(rungCreditValue(f, config)).toBe(f);
    expect(rungCredit(0.7, config)).toBe(0.7);
  });

  it('monotone and bounded; Value twin = exact twin', () => {
    const rng = mulberry32(3);
    for (let t = 0; t < 500; t++) {
      const a = rng();
      const b = Math.min(1, a + rng() * 0.05);
      expect(rungCredit(b, SYS)).toBeGreaterThanOrEqual(rungCredit(a, SYS));
      expect(rungCreditValue(val(a), SYS).data).toBeCloseTo(rungCredit(a, SYS), 12);
    }
  });
});

describe('System score: inside the score', () => {
  it('Evolver score is bit-identical to a cfg without the knob (old snapshots)', () => {
    const { strict: _drop, ...rest } = config;
    const old = rest as unknown as Config;
    for (const f of [golden, seedToFigure(3), seedToFigure(9)]) expect(scoreExact(f, data, old).total).toBe(scoreExact(f, data).total);
  });

  it('golden bars: every relation ≈ fully credited under the System score', () => {
    const b = scoreExact(golden, data, SYS);
    for (const r of b.relations) expect(r.carriers[0]!.q).toBeGreaterThan(r.carriers[0]!.salience - 1e-6);
  });

  it('a random figure earns ≈ nothing under the System score (no graded credit)', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const ev = scoreExact(seedToFigure(seed), data);
      const st = scoreExact(seedToFigure(seed), data, SYS);
      expect(st.reward).toBeLessThanOrEqual(ev.reward + 1e-9);
    }
  });

  it('every cell is salience × (stepped ladder) — no rung credit without a pass', () => {
    const b = scoreExact(seedToFigure(4), data, SYS);
    for (const r of b.relations)
      for (const c of r.carriers) {
        const allFail = c.rungs.every((g) => g.f < P - 0.02);
        if (allFail) expect(c.q).toBeLessThan(1e-6);
      }
  });

  it('lockstep + gradcheck under the System score', () => {
    const cfgT: Config = { ...SYS, T: 0.002 };
    for (const f of [golden, seedToFigure(5)]) {
      expect(Math.abs(scoreValue(leavesOf(f), data, cfgT).total.data - scoreExact(f, data, cfgT).total)).toBeLessThan(0.05);
    }
    const rep = gradcheckBuild((leaves) => scoreValue(leaves, data, SYS).total, Array.from(seedToFigure(21)), { h: config.gradcheck.epsFD, tol: 1e-5 });
    expect(rep.relL2).toBeLessThan(1e-5);
  });
});

describe('the baseline: carried at least once', () => {
  it('bars carry both relations; the baseline reads the same under both scores', () => {
    const ev = scoreExact(golden, data);
    const st = scoreExact(golden, data, SYS);
    expect(ev.baseline).toBeGreaterThan(1.99);
    expect(st.baseline).toBe(ev.baseline);
    for (const r of ev.relations) expect(r.carried).toBeGreaterThan(0.99);
  });

  it('OR bounds: ≥ each reading that passes every rung, ≤ the sum of them, < 1', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const b = scoreExact(seedToFigure(seed), data);
      for (const r of b.relations) {
        const passes = r.carriers.map((c) => c.rungs.reduce((p, g) => p * passMark(g.f, config), c.salience));
        expect(r.carried!).toBeGreaterThanOrEqual(Math.max(0, ...passes) - 1e-12);
        expect(r.carried!).toBeLessThanOrEqual(passes.reduce((a, x) => a + x, 0) + 1e-12);
        expect(r.carried!).toBeLessThanOrEqual(1);
      }
      expect(b.baseline).toBeCloseTo(b.relations.reduce((a, r) => a + r.carried!, 0), 12);
    }
  });

  it('random figures sit near 0 (no reading is perfect by accident)', () => {
    let worst = 0;
    for (let seed = 1; seed <= 20; seed++) worst = Math.max(worst, scoreExact(seedToFigure(seed), data).baseline!);
    expect(worst).toBeLessThan(0.5);
  });
});

describe('the baseline in the score database', () => {
  const cell = (rel: number, carried: Record<string, number> | undefined): RawTerms => ({ rel: { order: rel, sales: rel }, raw: { 'pen:offPageInk': 0.1 }, ...(carried ? { carried } : {}) });

  it('recombine ignores it; rawTermsOf stores it', () => {
    const a = cell(0.9, { order: 1, sales: 1 });
    const b = cell(0.9, { order: 0, sales: 0 });
    const w = linearWeights(config);
    expect(recombine(a, w)).toBe(recombine(b, w));
    const t = rawTermsOf(scoreExact(golden, data));
    expect(baselineOf(t)).toBeGreaterThan(1.99);
    expect(baselineOf(cell(1, undefined))).toBeNaN();
  });

  it('round-trips through both packed forms; old tables come back without it', () => {
    const db = emptyDb();
    db.setups.s = { signature: 's', createdAt: 1, entries: { a: { 1: cell(0.5, { order: 0.25, sales: 1 }) }, b: { 1: cell(0.5, { order: 0.75, sales: 0.5 }) } } };
    for (const back of [unpack(pack(db)), viaColumns(db)]) {
      expect(back.setups.s!.entries.a![1]!.carried).toEqual({ order: 0.25, sales: 1 });
      expect(back.setups.s!.entries.b![1]!.carried).toEqual({ order: 0.75, sales: 0.5 });
    }
    const old = emptyDb();
    old.setups.s = { signature: 's', createdAt: 1, entries: { a: { 1: cell(0.5, undefined) } } };
    expect(unpack(pack(old)).setups.s!.entries.a![1]!.carried).toBeUndefined();
    expect(viaColumns(old).setups.s!.entries.a![1]!.carried).toBeUndefined();
  });

  it('rank(): drops systems below the baseline, ranks by it on request, keeps old ones', () => {
    const sig = structuralSignature(config);
    const db = emptyDb();
    const sys = ['full', 'half', 'old'].map((id) => ({ id, name: id }) as unknown as RepSystem);
    db.setups[sig] = {
      signature: sig,
      createdAt: 0,
      entries: {
        full: { 1: cell(0.6, { order: 1, sales: 1 }), 2: cell(0.6, { order: 1, sales: 1 }) },
        half: { 1: cell(0.9, { order: 1, sales: 0 }), 2: cell(0.9, { order: 1, sales: 0 }) },
        old: { 1: cell(0.7, undefined), 2: cell(0.7, undefined) },
      },
    };
    const all = rank(db, config, sys, [1, 2]);
    expect(all.map((r) => r.systemId)).toEqual(['half', 'old', 'full']); // by score
    expect(all.find((r) => r.systemId === 'full')!.baseline).toBe(2);
    const gated = rank(db, config, sys, [1, 2], linearWeights(config), { minBaseline: 0.99 });
    expect(gated.map((r) => r.systemId)).toEqual(['old', 'full']); // half carries 1 of 2
    const byB = rank(db, config, sys, [1, 2], linearWeights(config), { by: 'baseline' });
    expect(byB.map((r) => r.systemId)).toEqual(['full', 'half']); // old has no baseline to rank by
    expect(byB[0]!.mean).toBe(2);
  });

  it('the bundle stores both scores for every switch setup and family', () => {
    const setups = structuralSetups(config);
    const sigs = new Set(setups.map((s) => s.signature));
    for (const s of setups) {
      const other = scoreKindCfg(s.cfg, !s.cfg.strict.on);
      expect(sigs.has(structuralSignature(other))).toBe(true);
    }
    expect(setups.filter((s) => s.cfg.strict.on).length).toBe(setups.filter((s) => !s.cfg.strict.on).length);
  });
});
