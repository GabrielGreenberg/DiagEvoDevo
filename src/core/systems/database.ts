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
import { inFigureSpace, type Figure } from '../figure';
import { SCORING_OPTIONS, applyScoringValues, defaultScoringValues, type OptionValue } from '../../scoringOptions';
import { seedToDataSet } from '../data';
import { BUILTIN_SYSTEMS } from './builtins';
import { systemFromDefinition, systemKey, type SystemDefinition } from './define';
import { extractParts } from './extract';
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
  /** 2: systems carry their canonical drawing (enumerate.ts canonicalize). */
  version: 2;
  /** The readings the systems are complete over (config systems.database.readings when built). */
  readings: string[];
  /** The datasets every system is scored on. */
  seeds: number[];
  /** What the enumeration did: the reference dataset, specs in the plan, how many could be drawn. */
  enumeration: { dataSeed: number; specCount: number; feasible: number; uncanonical: number; outOfSpace?: number };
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
  /** Drawings by `${systemId}|${seed}`: reused when present, added when drawn (a scalar sweep
   *  redraws nothing — a drawing does not depend on the scoring setup). */
  drawings: Map<string, Figure> = new Map(),
  /** Collects the ids of systems left out because a drawing broke the figure space. */
  banned?: string[],
): Generator<{ done: number; total: number }, void, void> {
  const data = new Map<number, DataSet>();
  const total = systems.length * seeds.length;
  let done = 0;
  for (const s of systems) {
    // draw on every dataset first: a system any of whose drawings leaves the figure space (config
    // figureSpace — negative coordinates) is banned and gets no scores at all
    const figs = seeds.map((seed) => {
      let d = data.get(seed);
      if (!d) data.set(seed, (d = seedToDataSet(seed, drawCfg)));
      const key = `${s.id}|${seed}`;
      let fig = drawings.get(key);
      if (!fig) drawings.set(key, (fig = s.realize(d, drawCfg)));
      return { seed, d, fig };
    });
    const allowed = figs.every((x) => inFigureSpace(x.fig, drawCfg));
    if (!allowed) banned?.push(s.id);
    for (const { seed, d, fig } of figs) {
      if (allowed)
        for (const cfg of setups) {
          const sig = structuralSignature(cfg);
          const t = (db.setups[sig] ??= { signature: sig, createdAt: 0, entries: {} });
          (t.entries[s.id] ??= {})[seed] = rawTermsFor(fig, d, cfg);
        }
      yield { done: ++done, total };
    }
  }
}

/** Does the system draw inside the figure space (config figureSpace: no negative coordinates) on
 *  every dataset? A system that does not is banned from the database (scoreSystemsSteps). */
export function drawsInFigureSpace(s: RepSystem, seeds: readonly number[], cfg: Config): boolean {
  return seeds.every((seed) => inFigureSpace(s.realize(seedToDataSet(seed, cfg), cfg), cfg));
}

/**
 * The built-in (or library) systems that ARE a bundle system: the same system key — the same
 * correspondences and held-still readings — read off the system's drawing of the bundle's reference
 * dataset (as enumeration keys its systems). Such a system is one system drawn twice: the bundle
 * holds its canonical drawing (order at evenly spaced levels starting one step off the axis,
 * standard still levels), the built-in its hand-made recipe (the Bar chart's first bar ON the axis,
 * its own spacing). The Database tab ranks each system once, under the canonical drawing.
 * Returns other id → bundle system id.
 */
export function bundleTwins(others: readonly RepSystem[], b: Pick<DatabaseBundle, 'systems' | 'readings' | 'enumeration'>, bundled: readonly RepSystem[], cfg: Config): Map<string, string> {
  const d = seedToDataSet(b.enumeration.dataSeed, cfg);
  const idOfKey = new Map<string, string>();
  b.systems.forEach((s, i) => { const id = bundled[i]?.id; if (id) idOfKey.set(s.key, id); });
  const out = new Map<string, string>();
  for (const s of others) {
    const twin = idOfKey.get(systemKey(extractParts(s.realize(d, cfg), d, cfg)));
    if (twin) out.set(s.id, twin);
  }
  return out;
}

/** Every system the Database tab ranks: the built-ins first, then the bundle's. */
export const databaseSystems = (bundled: readonly RepSystem[]): RepSystem[] => [...BUILTIN_SYSTEMS, ...bundled];

export function isDatabaseBundle(x: unknown): x is DatabaseBundle {
  const b = x as DatabaseBundle;
  return (
    !!b &&
    b.version === 2 &&
    Array.isArray(b.readings) &&
    Array.isArray(b.seeds) &&
    !!b.enumeration &&
    Array.isArray(b.systems) &&
    b.systems.every((s) => isFoundSystem(s, false))
  );
}

/**
 * One representative setup per DISTINCT structural signature reachable with the Scoring panel's
 * on/off and choice options (numbers at their defaults): every combination is applied, and those
 * that differ only in linear weights (bonus/penalty on/off and strengths) collapse to one. These are
 * the setups the bundle stores, so every toggle combination ranks without scoring anything.
 */
export function structuralSetups(cfg: Config): { signature: string; values: Record<string, OptionValue>; cfg: Config }[] {
  const switches = SCORING_OPTIONS.filter((o) => o.kind.type !== 'number');
  const out = new Map<string, { signature: string; values: Record<string, OptionValue>; cfg: Config }>();
  const rec = (i: number, v: Record<string, OptionValue>): void => {
    if (i === switches.length) {
      const c = databaseCfg(applyScoringValues(cfg, v));
      const signature = structuralSignature(c);
      if (!out.has(signature)) out.set(signature, { signature, values: { ...v }, cfg: c });
      return;
    }
    const o = switches[i]!;
    const vals: OptionValue[] = o.kind.type === 'toggle' ? [true, false] : o.kind.type === 'choice' ? o.kind.choices.map((c) => c.value) : [];
    for (const x of vals) rec(i + 1, { ...v, [o.id]: x });
  };
  rec(0, { ...defaultScoringValues() });
  return [...out.values()];
}

