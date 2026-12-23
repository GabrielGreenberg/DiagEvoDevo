// src/core/penalties/derivedInk.test.ts
//
// ADVERSARIAL tests for DERIVED readings and the data-ink penalty (config dataInk.derived,
// 2026-12-18 — Gabriel: "count each visible fact once"). Each tries to break one invariant:
//   1. exactly the cross-selected ends are derived, and the flag survives the carrier merge;
//   2. the claim that licenses the exemption: a derived reading IS a function of other readings —
//      left/right x, lower/upper y and the tilt's sense fix all four ends (read exactly, ε_sort = 0);
//   3. under 'exempt', switching the derived readings on changes the meaningless-variation penalty
//      by NOTHING — no new charge, no dilution of anyone else's — on both the exact and the
//      differentiable path, for random figures and for a slope graph;
//   4. the test can fail: under 'charged' the same switch moves the penalty, and a slope graph's
//      lower/upper-end x are loud and meaningless (the charge the exemption removes);
//   5. derived readings still CARRY: the slope graph's left-end y / right-end y keep their reward.

import { describe, it, expect } from 'vitest';
import { N_ITEMS, config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { seedToFigure, type Figure } from '../figure';
import { val } from '../autograd/engine';
import { frameFromConfig, pageFromConfig } from '../frame';
import { allCarriers, REGISTRY } from '../measurements/registry';
import { isCrossPart } from '../measurements/types';
import { scoreExact, scoreValue } from '../score';
import { databaseCfg } from '../systems/database';
import { canonicalize, realizeSpec, type Spec } from '../systems/enumerate';

const CROSS_IDS = ['loPar.projPerp', 'hiPar.projPerp', 'loPerp.projPar', 'hiPerp.projPar'].flatMap((c) => [`frame.${c}`, `page.${c}`]);
const on = (cfg: Config, derived: 'exempt' | 'charged'): Config => ({
  ...cfg,
  penalties: { ...cfg.penalties, spuriousness: 1 },
  dataInk: { ...cfg.dataInk, definition: 'perReading', derived },
  carriers: { ...cfg.carriers, disabled: cfg.carriers.disabled.filter((id) => !CROSS_IDS.includes(id)) },
});
const off = (cfg: Config, derived: 'exempt' | 'charged'): Config => {
  const c = on(cfg, derived);
  return { ...c, carriers: { ...c.carriers, disabled: [...new Set([...c.carriers.disabled, ...CROSS_IDS])] } };
};
const inkExact = (f: Figure, cfg: Config, seed = 1): number => scoreExact(f, seedToDataSet(seed, cfg), cfg).penalties.find((p) => p.name === 'spuriousness')!.value;
/** The differentiable penalty (callers zero every other penalty, so it is the data ink alone). */
const inkValue = (f: Figure, cfg: Config, seed = 1): number => scoreValue(Array.from(f, (x) => val(x)), seedToDataSet(seed, cfg), cfg).penalty.data;

const slopeGraph = (seed: number, cfg: Config): Figure => {
  const dc = databaseCfg(cfg);
  const d = seedToDataSet(seed, dc);
  const spec: Spec = { readings: ['frame.lo.projPar', 'frame.hi.projPar', 'frame.loPar.projPerp', 'frame.hiPar.projPerp'], roles: ['still', 'still', 'order', 'values'] };
  return canonicalize(spec, d, dc, realizeSpec(spec, d, dc).figure)!.result.figure;
};

describe('derived readings: which', () => {
  it('exactly the cross-selected ends are derived, and their carriers say so', () => {
    for (const m of REGISTRY.values()) expect(m.derived).toBe(isCrossPart(m.part));
    for (const c of allCarriers(config)) {
      expect(c.derived).toBe(c.measurement.derived);
      // a class never mixes derived and base members
      for (const a of c.aliases) expect(REGISTRY.get(a)!.derived).toBe(c.derived);
    }
    expect(allCarriers(config).filter((c) => c.derived).length).toBe(4);
  });
});

describe('derived readings: a function of base readings', () => {
  it('left/right x, lower/upper y and the tilt’s sense fix all four ends', () => {
    const frame = frameFromConfig(config);
    const page = pageFromConfig(config);
    const read = (id: string, f: Figure) => REGISTRY.get(id)!.extract(f, frame, page, 0);
    const seen = { up: 0, down: 0 };
    for (let s = 1; s <= 30; s++) {
      const f = seedToFigure(s);
      const [lx, rx, ly, uy, tilt] = ['frame.lo.projPar', 'frame.hi.projPar', 'frame.lo.projPerp', 'frame.hi.projPerp', 'frame.displacement.angle'].map((id) => read(id, f));
      const [leftY, rightY, lowerX, upperX] = ['frame.loPar.projPerp', 'frame.hiPar.projPerp', 'frame.loPerp.projPar', 'frame.hiPerp.projPar'].map((id) => read(id, f));
      for (let i = 0; i < N_ITEMS; i++) {
        const rising = tilt![i]! > 0; // '/' : the left end is the lower end
        if (rising) seen.up++;
        else seen.down++;
        expect(leftY![i]!).toBeCloseTo(rising ? ly![i]! : uy![i]!, 9);
        expect(rightY![i]!).toBeCloseTo(rising ? uy![i]! : ly![i]!, 9);
        expect(lowerX![i]!).toBeCloseTo(rising ? lx![i]! : rx![i]!, 9);
        expect(upperX![i]!).toBeCloseTo(rising ? rx![i]! : lx![i]!, 9);
      }
    }
    // both senses exercised
    expect(seen.up).toBeGreaterThan(50);
    expect(seen.down).toBeGreaterThan(50);
  });
});

describe('data ink under dataInk.derived = exempt', () => {
  it('switching the derived readings on changes the penalty by nothing (exact path, random figures)', () => {
    for (let s = 1; s <= 12; s++) {
      const f = seedToFigure(s);
      expect(inkExact(f, on(config, 'exempt'), s)).toBe(inkExact(f, off(config, 'exempt'), s));
    }
  });

  it('… and on the differentiable path', () => {
    for (let s = 1; s <= 4; s++) {
      const f = seedToFigure(s);
      const c = on(config, 'exempt');
      const only = { ...c, penalties: { ...c.penalties, offPageInk: 0, frozenDof: 0, economy: 0 } };
      const onlyOff = { ...off(config, 'exempt'), penalties: only.penalties };
      expect(inkValue(f, only, s)).toBeCloseTo(inkValue(f, onlyOff, s), 12);
      // the two paths agree to the reader's smoothing (they differ by ≲ 3e-3 on main without
      // derived readings too — not this change's concern)
      expect(Math.abs(inkValue(f, only, s) - inkExact(f, only, s))).toBeLessThan(1e-2);
    }
  });

  it('a slope graph pays nothing for its tilt flips through its end readings', () => {
    for (const s of [1, 2, 3]) {
      const f = slopeGraph(s, config);
      const ex = databaseCfg(on(config, 'exempt'));
      const ch = databaseCfg(on(config, 'charged'));
      // the database's readings include the ends; dropping them from the database cfg must not move the exempt penalty
      const exNoEnds = off(ex, 'exempt');
      expect(inkExact(f, ex, s)).toBe(inkExact(f, exNoEnds, s));
      // falsifiable: under the old rule lower-end x / upper-end x are loud and carry nothing
      // (they jump between the rails as the tilt flips) — exactly the charge the exemption removes
      const b = scoreExact(f, seedToDataSet(s, ch), ch);
      for (const id of ['frame.loPerp.projPar', 'frame.hiPerp.projPar']) {
        const rows = b.relations.flatMap((r) => r.carriers.filter((c) => c.id === id || c.aliases.includes(id)));
        expect(rows.length).toBe(2);
        expect(rows[0]!.salience * (1 - Math.max(...rows.map((r) => r.q)))).toBeGreaterThan(0.2);
      }
    }
  }, 300_000);
});

describe('data ink under dataInk.derived = charged (the old rule)', () => {
  it('switching the derived readings on DOES move the penalty — the invariance above is not vacuous', () => {
    let moved = 0;
    for (let s = 1; s <= 12; s++) {
      const f = seedToFigure(s);
      if (Math.abs(inkExact(f, on(config, 'charged'), s) - inkExact(f, off(config, 'charged'), s)) > 1e-6) moved++;
    }
    expect(moved).toBe(12);
  });
});

describe('derived readings still carry', () => {
  it('the slope graph’s left-end y / right-end y keep their reward under exempt', () => {
    const f = slopeGraph(1, config);
    const ex = databaseCfg(on(config, 'exempt'));
    const ch = databaseCfg(on(config, 'charged'));
    const d = seedToDataSet(1, ex);
    const a = scoreExact(f, d, ex);
    const b = scoreExact(f, d, ch);
    expect(a.reward).toBe(b.reward);
    for (const r of a.relations) expect(r.carriers[0]!.q).toBeGreaterThan(0.9);
    expect(a.relations.some((r) => r.carriers[0]!.id.includes('Par.projPerp'))).toBe(true);
  }, 300_000);
});
