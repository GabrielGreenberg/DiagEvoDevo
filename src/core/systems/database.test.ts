// The SYSTEM DATABASE (core/systems/database.ts + the bundled database.json).
//
// Invariants attacked:
//   • READINGS — databaseCfg switches on exactly the database readings, whatever the app has on;
//     the database knobs are not part of what a score means.
//   • COMPLETE — the bundle is the WHOLE plan over those readings (every spec tried), on the
//     configured datasets, and every system (bundled and built-in) has a cell for every dataset
//     under every structural setup the Scoring panel's switches reach — the app ranks any switch
//     combination without scoring anything.
//   • FAITHFUL — a stored cell recombines to the score of the system drawn afresh (to the bundle's
//     6 significant digits), under both setups.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { inFigureSpace } from '../figure';
import { allCarriers, carriers } from '../measurements/registry';
import { SCORING_PRESETS, applyScoringValues } from '../../scoringOptions';
import { BUILTIN_SYSTEMS } from './builtins';
import { bundleSystems, bundleTwins, databaseCfg, familyCfg, familyOf, databaseSeeds, isDatabaseBundle, onDatabaseReadings, structuralSetups, type DatabaseBundle } from './database';
import { enumerationPlan } from './enumerate';
import { linearWeights, missing, rawTermsFor, recombine, structuralSignature } from './scoreDb';
import { unpack } from '../../persistence/scoreDb';
import { loadBundledDatabase } from '../../persistence/databaseBundle';

const bundled = await loadBundledDatabase();

const cfg = databaseCfg(config);
const setups: Config[] = structuralSetups(config).map((x) => x.cfg);

/** A system whose key holds every correspondence and every still reading of `key` (it may hold
 *  more: a reading added to the database since — the endpoint readings, 2026-12-17 — that the
 *  drawing also carries or holds still joins its key). */
const holds = (key: string) => (s: { key: string }): boolean => {
  const [carry, still] = key.split('|').map((p) => p.split(','));
  const [sc, ss] = s.key.split('|').map((p) => new Set(p.split(',')));
  return carry!.every((t) => sc!.has(t)) && still!.every((t) => ss!.has(t));
};

describe('database: readings', () => {
  it('databaseCfg switches on exactly the database readings, from any starting set', () => {
    expect(carriers(cfg).map((c) => c.id).sort()).toEqual([...config.systems.database.readings].sort());
    expect(onDatabaseReadings(cfg)).toBe(true);
    expect(onDatabaseReadings(config)).toBe(config.systems.database.readings.length === allCarriers(config).length);
    const fewer: Config = { ...config, carriers: { disabled: [config.systems.database.readings[0]!] } };
    expect(structuralSignature(databaseCfg(fewer))).toBe(structuralSignature(cfg));
  });

  it('the switches reach a handful of structural setups, Default and Neutral among them; every other switch is a weight', () => {
    const sigs = setups.map((c) => structuralSignature(c));
    expect(new Set(sigs).size).toBe(sigs.length);
    for (const p of SCORING_PRESETS) expect(sigs).toContain(structuralSignature(databaseCfg(applyScoringValues(config, p.values))));
    // flipping a bonus or penalty on/off, or its strength, never leaves the set
    const v = { ...SCORING_PRESETS[0]!.values, agreement: false, visibleRuler: true, constantBaseline: true, onPageStrength: 2, meaninglessVariationStrength: 2 };
    expect(sigs).toContain(structuralSignature(databaseCfg(applyScoringValues(config, v))));
  });

  it('each data family is its own setup (the same seed is another dataset); well-spaced data keep their gap', () => {
    const fams = new Set(setups.map((c) => familyOf(c)));
    expect([...fams].sort()).toEqual([...config.systems.database.families].sort());
    expect(structuralSignature(familyCfg(cfg, 'spaced'))).not.toBe(structuralSignature(familyCfg(cfg, 'logUniform')));
    const sp = familyCfg(config, 'spaced');
    for (let seed = 1; seed <= 50; seed++) {
      const v = Array.from(seedToDataSet(seed, sp).values).sort((a, b) => a - b);
      expect(v[0]!).toBeGreaterThanOrEqual(config.dataInit.min);
      expect(v[11]!).toBeLessThanOrEqual(config.dataInit.max);
      for (let i = 1; i < 12; i++) expect(v[i]! - v[i - 1]!).toBeGreaterThanOrEqual(config.dataInit.minGap * (config.dataInit.max - config.dataInit.min) - 1e-9);
    }
    // the default family is today's data, unchanged
    expect(Array.from(seedToDataSet(3, familyCfg(config, 'logUniform')).values)).toEqual(Array.from(seedToDataSet(3, config).values));
  });

  it('item visibility is a switch: both settings are stored setups', () => {
    const on = setups.filter((c) => c.salience.occlusion.on).length;
    expect(on).toBe(setups.length / 2);
  });

  it('the database knobs do not change what a score means', () => {
    const tweaked = { ...config, systems: { ...config.systems, database: { ...config.systems.database, datasets: 3, fillTop: 1, show: 5 } } };
    expect(structuralSignature(tweaked)).toBe(structuralSignature(config));
  });
});

describe('database: the bundle', () => {
  const b = bundled as unknown as DatabaseBundle;

  it('is the whole plan over the database readings, on the configured datasets', () => {
    expect(isDatabaseBundle(bundled)).toBe(true);
    const plan = enumerationPlan(cfg);
    expect([...b.readings].sort()).toEqual([...config.systems.database.readings].sort());
    expect(b.enumeration.specCount).toBe(plan.specCount);
    expect(b.seeds).toEqual(databaseSeeds(config));
    expect(b.systems.length).toBeGreaterThan(100);
    expect(new Set(b.systems.map((s) => s.key)).size).toBe(b.systems.length);
  });

  it('a built-in that is a bundle system is found as its twin (one system, one row): the Bar chart is the canonical vertical bars', () => {
    const cfg = databaseCfg(config);
    const b = bundled as unknown as DatabaseBundle;
    const sys = bundleSystems(b, cfg);
    const twins = bundleTwins(BUILTIN_SYSTEMS, b, sys, cfg);
    const bars = sys.find((s) => s.id === twins.get('bars'));
    expect(bars?.note).toMatch(/length carries values/);
    expect(bars?.note).toMatch(/carries label order/);
    // a different system is no twin: mid-anchored bars hold no lower y still
    expect(twins.has('mid-anchored-bars')).toBe(false);
    // the twin's canonical drawing starts one order step off the axis; the built-in's on it
    const d = seedToDataSet(b.enumeration.dataSeed, cfg);
    expect(bars!.realize(d, cfg)[0]).toBeGreaterThan(1);
    expect(BUILTIN_SYSTEMS.find((s) => s.id === 'bars')!.realize(d, cfg)[0]).toBeCloseTo(0, 6);
  });

  it('the flopped bar chart (bars along x from the axis, length = label order, height = values) is in, drawn from the axis', () => {
    // its near-distance reading is blind to sign: the solver used to land some datasets' bars at
    // y = −value (banned), and the representative started its order lengths at 45 (2026-12-16)
    const k = b.systems.findIndex(holds('order+frame.hi.projPar,order+page.displacement.magnitude,sales+frame.hi.projPerp,sales+frame.lo.magnitude|frame.lo.projPar,page.displacement.angle'));
    expect(k).toBeGreaterThanOrEqual(0);
    expect(b.systems[k]!.spec.canonical?.start.every((v) => v === 0)).toBe(true);
    const cfg = databaseCfg(config);
    const sys = bundleSystems(b, cfg)[k]!;
    for (const seed of b.seeds) {
      const f = sys.realize(seedToDataSet(seed, cfg), cfg);
      expect(inFigureSpace(f, cfg)).toBe(true);
      expect(Math.abs(Math.min(f[0]!, f[2]!))).toBeLessThan(cfg.figureSpace.tol); // the first bar starts on the axis (held still to solver.exactTol)
    }
  });

  it('every system has every dataset under every structural setup (nothing left to score)', () => {
    const db = unpack(b.scores);
    // a built-in whose drawing leaves the figure space (config figureSpace: no negative
    // coordinates) is banned: it has NO scores at all, never a partial set
    const allowed = (s: (typeof BUILTIN_SYSTEMS)[number]): boolean => b.seeds.every((seed) => inFigureSpace(s.realize(seedToDataSet(seed, cfg), cfg), cfg));
    const banned = BUILTIN_SYSTEMS.filter((s) => !allowed(s));
    expect(banned.map((s) => s.id)).toContain('mirrored-bars'); // the bars hanging below the axis
    const sys = [...BUILTIN_SYSTEMS.filter(allowed), ...bundleSystems(b, cfg)];
    for (const s of setups) {
      expect(missing(db, s, sys, b.seeds)).toHaveLength(0);
      for (const x of banned) expect(db.setups[structuralSignature(s)]!.entries[x.id], x.id).toBeUndefined();
    }
    // and every bundled system's reference drawing is in the figure space
    for (const x of b.systems) expect(inFigureSpace(x.figure, cfg), x.label).toBe(true);
  }, 60_000);

  it('stored cells recombine to the score of the system drawn afresh', () => {
    const db = unpack(b.scores);
    const sys = bundleSystems(b, cfg);
    const picks = [sys[0]!, sys[Math.floor(sys.length / 2)]!, sys[sys.length - 1]!, BUILTIN_SYSTEMS[0]!];
    for (const s of picks)
      for (const seed of b.seeds.slice(0, 2))
        for (const c of setups) {
          // each setup's own data family: the same seed is another dataset there
          const d = seedToDataSet(seed, c);
          const fig = s.realize(d, c);
          const fresh = recombine(rawTermsFor(fig, d, c), linearWeights(c));
          const stored = recombine(db.setups[structuralSignature(c)]!.entries[s.id]![seed]!, linearWeights(c));
          expect(Math.abs(stored - fresh)).toBeLessThan(1e-4 * Math.max(1, Math.abs(fresh)));
        }
  }, 300_000);

  it('the swapped bar chart stands upright ON the axis: its tilt reads still, its rule holds lower y exactly', () => {
    // 2026-12-13: with tilt's flicker at verticality gone, the swapped bar chart (x = values,
    // length = label order) reads back with lower y AND tilt still, and is represented by a rule
    // that fixes both outright — not one that leaves the baseline to fall near the axis.
    const sw = b.systems.find(holds('order+frame.hi.projPerp,order+page.displacement.magnitude,sales+frame.hi.projPar,sales+frame.lo.magnitude|frame.lo.projPerp,page.displacement.angle'));
    expect(sw).toBeDefined();
    expect(sw!.loose!).toBeLessThanOrEqual(config.systems.solver.exactTol);
    const def = bundleSystems({ ...b, systems: [sw!] }, cfg)[0]!;
    for (const seed of b.seeds.slice(0, 3)) {
      const f = def.realize(seedToDataSet(seed, cfg), cfg);
      for (let i = 0; i < 12; i++) {
        expect(Math.abs(Math.min(f[4 * i + 1]!, f[4 * i + 3]!))).toBeLessThan(1e-4); // on the axis (held still to solver.exactTol)
        expect(Math.abs(f[4 * i + 2]! - f[4 * i]!)).toBeLessThan(1e-4); // upright (the solver holds tilt to exactTol, not to float precision; the 13-reading representative lands at ~6e-5)
      }
    }
    // most systems hold every constant exactly; the rest have no rule that does (mostly a held
    // tilt or mid angle). Measured: > 80% over 9 readings, 74% over 13 (2026-12-17)
    expect(b.systems.filter((s) => (s.loose ?? Infinity) <= config.systems.solver.exactTol).length).toBeGreaterThan(b.systems.length * 0.7);
  }, 60_000);
});
