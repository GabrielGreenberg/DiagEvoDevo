// src/core/systems/database.ts
//
// The SYSTEM DATABASE: every complete system over a fixed set of readings (config
// systems.database.readings), found by enumeration (enumerate.ts) and scored by the score database
// (scoreDb.ts) on a fixed set of datasets. This module says which readings and which datasets; the
// enumeration and the score database do the work. `npm run database` builds the bundle
// (database.json) that the Database tab ranks.

import type { Config } from '../../config';
import { allCarriers } from '../measurements/registry';
import { defaultSeeds } from './census';
import type { DataSet } from '../data';
import { seedToDataSet } from '../data';
import { BUILTIN_SYSTEMS } from './builtins';
import { systemFromDefinition, type SystemDefinition } from './define';
import { foundDefinition, isFoundSystem, type EnumerationReport, type FoundSystem } from './enumerate';
import { rawTermsFor, structuralSignature, type ScoreDbData } from './scoreDb';
import type { RepSystem } from './system';

/** cfg with exactly the database's readings switched on (every other reading switched off). */
export function databaseCfg(cfg: Config): Config {
  const keep = new Set(cfg.systems.database.readings);
  return { ...cfg, carriers: { ...cfg.carriers, disabled: allCarriers(cfg).map((c) => c.id).filter((id) => !keep.has(id)) } };
}

/** The datasets every system in the database is scored on. */
export const databaseSeeds = (cfg: Config): number[] => defaultSeeds(cfg.systems.database.datasets);

/** Are exactly the database's readings switched on in cfg? */
export function onDatabaseReadings(cfg: Config): boolean {
  const off = new Set(cfg.carriers.disabled);
  const on = allCarriers(cfg).map((c) => c.id).filter((id) => !off.has(id));
  const want = new Set(cfg.systems.database.readings);
  return on.length === want.size && on.every((id) => want.has(id));
}

// ── the bundle ───────────────────────────────────────────────────────────────


/** One system of the database: what the enumeration found (its reference drawing included). */
export type DatabaseSystem = Omit<FoundSystem, 'total'>;

export interface DatabaseBundle {
  version: 1;
  /** The readings the systems are complete over (config systems.database.readings when built). */
  readings: string[];
  /** The datasets every system is scored on. */
  seeds: number[];
  /** What the enumeration did: the reference dataset, specs in the plan, how many could be drawn. */
  enumeration: { dataSeed: number; specCount: number; feasible: number };
  systems: DatabaseSystem[];
  /** Raw terms per (structural setup, system id, seed), in the score database's packed form. */
  scores: unknown;
  createdAt: number;
}

/** The library definitions of a bundle's systems (ids `enum-<hash>`, as "Add to Systems" stores). */
export function bundleDefinitions(b: Pick<DatabaseBundle, 'systems' | 'readings' | 'enumeration'>, cfg: Config): SystemDefinition[] {
  const rep: Pick<EnumerationReport, 'dataSeed' | 'readings'> = { dataSeed: b.enumeration.dataSeed, readings: b.readings };
  return b.systems.map((s) => foundDefinition({ ...s, total: 0 }, rep, cfg, 0));
}

/** The live systems of a bundle, realized by the solver. */
export const bundleSystems = (b: Pick<DatabaseBundle, 'systems' | 'readings' | 'enumeration'>, cfg: Config): RepSystem[] => bundleDefinitions(b, cfg).map(systemFromDefinition);

/**
 * Score systems × seeds under each setup (each setup is a full cfg; only its structural part
 * matters, linear weights are recombined later). Each system is drawn ONCE per dataset — the
 * drawing does not depend on the scoring setup — and scored under every setup. Yields progress.
 */
export function* scoreSystemsSteps(
  db: ScoreDbData,
  systems: readonly RepSystem[],
  seeds: readonly number[],
  setups: readonly Config[],
  drawCfg: Config,
): Generator<{ done: number; total: number }, void, void> {
  const data = new Map<number, DataSet>();
  const total = systems.length * seeds.length;
  let done = 0;
  for (const s of systems)
    for (const seed of seeds) {
      let d = data.get(seed);
      if (!d) data.set(seed, (d = seedToDataSet(seed, drawCfg)));
      const fig = s.realize(d, drawCfg);
      for (const cfg of setups) {
        const sig = structuralSignature(cfg);
        const t = (db.setups[sig] ??= { signature: sig, createdAt: 0, entries: {} });
        (t.entries[s.id] ??= {})[seed] = rawTermsFor(fig, d, cfg);
      }
      yield { done: ++done, total };
    }
}

/** Every system the Database tab ranks: the built-ins first, then the bundle's. */
export const databaseSystems = (bundled: readonly RepSystem[]): RepSystem[] => [...BUILTIN_SYSTEMS, ...bundled];

export function isDatabaseBundle(x: unknown): x is DatabaseBundle {
  const b = x as DatabaseBundle;
  return (
    !!b &&
    b.version === 1 &&
    Array.isArray(b.readings) &&
    Array.isArray(b.seeds) &&
    !!b.enumeration &&
    Array.isArray(b.systems) &&
    b.systems.every((s) => isFoundSystem(s, false))
  );
}
