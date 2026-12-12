// The SYSTEM DATABASE (core/systems/database.ts + the bundled database.json).
//
// Invariants attacked:
//   • READINGS — databaseCfg switches on exactly the database readings, whatever the app has on;
//     the database knobs are not part of what a score means.
//   • COMPLETE — the bundle is the WHOLE plan over those readings (every spec tried), on the
//     configured datasets, and every system (bundled and built-in) has a cell for every dataset
//     under the Default and Neutral setups — the app ranks it without scoring anything.
//   • FAITHFUL — a stored cell recombines to the score of the system drawn afresh (to the bundle's
//     6 significant digits), under both setups.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { allCarriers, carriers } from '../measurements/registry';
import { SCORING_PRESETS, applyScoringValues } from '../../scoringOptions';
import { BUILTIN_SYSTEMS } from './builtins';
import { bundleSystems, databaseCfg, databaseSeeds, isDatabaseBundle, onDatabaseReadings, type DatabaseBundle } from './database';
import { enumerationPlan } from './enumerate';
import { linearWeights, missing, rawTermsFor, recombine, structuralSignature } from './scoreDb';
import { unpack } from '../../persistence/scoreDb';
import bundled from './database.json';

const cfg = databaseCfg(config);
const setups: Config[] = SCORING_PRESETS.filter((p) => p.id === 'default' || p.id === 'neutral').map((p) => applyScoringValues(cfg, p.values));

describe('database: readings', () => {
  it('databaseCfg switches on exactly the database readings, from any starting set', () => {
    expect(carriers(cfg).map((c) => c.id).sort()).toEqual([...config.systems.database.readings].sort());
    expect(onDatabaseReadings(cfg)).toBe(true);
    expect(onDatabaseReadings(config)).toBe(config.systems.database.readings.length === allCarriers(config).length);
    const fewer: Config = { ...config, carriers: { disabled: [config.systems.database.readings[0]!] } };
    expect(structuralSignature(databaseCfg(fewer))).toBe(structuralSignature(cfg));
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

  it('every system has every dataset under Default and Neutral (nothing left to score)', () => {
    const db = unpack(b.scores);
    const sys = [...BUILTIN_SYSTEMS, ...bundleSystems(b, cfg)];
    for (const s of setups) expect(missing(db, s, sys, b.seeds)).toHaveLength(0);
  }, 60_000);

  it('stored cells recombine to the score of the system drawn afresh', () => {
    const db = unpack(b.scores);
    const sys = bundleSystems(b, cfg);
    const picks = [sys[0]!, sys[Math.floor(sys.length / 2)]!, sys[sys.length - 1]!, BUILTIN_SYSTEMS[0]!];
    for (const s of picks)
      for (const seed of b.seeds.slice(0, 2)) {
        const d = seedToDataSet(seed, cfg);
        const fig = s.realize(d, cfg);
        for (const c of setups) {
          const fresh = recombine(rawTermsFor(fig, d, c), linearWeights(c));
          const stored = recombine(db.setups[structuralSignature(c)]!.entries[s.id]![seed]!, linearWeights(c));
          expect(Math.abs(stored - fresh)).toBeLessThan(1e-4 * Math.max(1, Math.abs(fresh)));
        }
      }
  }, 120_000);
});
