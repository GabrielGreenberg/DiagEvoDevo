// src/core/systems/database.ts
//
// The SYSTEM DATABASE: every complete system over a fixed set of readings (config
// systems.database.readings), found by enumeration (enumerate.ts) and scored by the score database
// (scoreDb.ts) on a fixed set of datasets. This module says which readings and which datasets; the
// enumeration and the score database do the work. `npm run database` builds the bundle
// (database.json + database.scores.bin, persistence/databaseBundle.ts) that the Database tab ranks.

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
import { familyInfo, type FamilyInfo } from './families';

/** cfg with exactly the database's readings switched on (every other reading switched off). */
export function databaseCfg(cfg: Config): Config {
  const keep = new Set(cfg.systems.database.readings);
  return { ...cfg, carriers: { ...cfg.carriers, disabled: allCarriers(cfg).map((c) => c.id).filter((id) => !keep.has(id)) } };
}

/** A data family: which kind of dataset seedToDataSet makes (config dataInit.distribution). */
export type DataFamily = Config['dataInit']['distribution'];
export const familyOf = (cfg: Config): DataFamily => cfg.dataInit.distribution;
/** cfg drawing its datasets from `family` (part of the score database's signature: the same seed
 *  is a different dataset in another family). */
export const familyCfg = (cfg: Config, family: DataFamily): Config => (familyOf(cfg) === family ? cfg : { ...cfg, dataInit: { ...cfg.dataInit, distribution: family } });
/** cfg under the SYSTEM score (true: config.strict on — only near-perfect readings count) or the
 *  graded EVOLVER score (false). Part of the score database's signature. */
export const scoreKindCfg = (cfg: Config, system: boolean): Config => (!!cfg.strict?.on === system ? cfg : { ...cfg, strict: { ...cfg.strict, on: system } });
/** In words, for the Database tab. */
export const FAMILY_LABELS: Record<DataFamily, string> = {
  logUniform: 'spread out (log-uniform 10–1000: small values bunch together)',
  uniform: 'uniform 10–1000',
  spaced: 'well spaced (random 10–1000, no two closer than 5% of the range)',
};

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
/** A bundled system: the enumeration's, plus its family (families.ts; absent in bundles built
 *  before 2026-12-17, then worked out when the tab loads). */
export type DatabaseSystem = Omit<FoundSystem, 'total'> & { family?: FamilyInfo };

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
  /** Raw terms per (structural setup, system id, seed), in the score database's column form
   *  (persistence/scoreDb.ts; on disk the metadata only, the columns in database.scores.bin). */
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
  /** Drawings by `${systemId}|${family}|${seed}`: reused when present, added when drawn (a scalar
   *  sweep redraws nothing — a drawing does not depend on the scoring setup, only on the data). */
  drawings: Map<string, Figure> = new Map(),
  /** Collects the ids of systems left out because a drawing broke the figure space. */
  banned?: string[],
): Generator<{ done: number; total: number }, void, void> {
  // the setups' data families (dataInit.distribution): each system is drawn once per family and
  // dataset, then scored under every setup of that family
  const families = [...new Set(setups.map(familyOf))];
  const data = new Map<string, DataSet>();
  const total = systems.length * seeds.length * families.length;
  let done = 0;
  for (const s of systems) {
    // draw on every dataset of every family first: a system any of whose drawings leaves the
    // figure space (config figureSpace — negative coordinates) is banned and gets no scores at all
    const figs = families.flatMap((family) => {
      const fc = familyCfg(drawCfg, family);
      return seeds.map((seed) => {
        const dk = `${family}|${seed}`;
        let d = data.get(dk);
        if (!d) data.set(dk, (d = seedToDataSet(seed, fc)));
        const key = `${s.id}|${dk}`;
        let fig = drawings.get(key);
        if (!fig) drawings.set(key, (fig = s.realize(d, fc)));
        return { family, seed, d, fig };
      });
    });
    const allowed = figs.every((x) => inFigureSpace(x.fig, drawCfg));
    if (!allowed) banned?.push(s.id);
    for (const { family, seed, d, fig } of figs) {
      if (allowed)
        for (const cfg of setups) {
          if (familyOf(cfg) !== family) continue;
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

/** The family of a system (families.ts): drawn on the first config systems.database.familySeeds
 *  datasets of `cfg`'s data family, what the data controls in all of those drawings. */
export function systemFamily(s: RepSystem, cfg: Config): FamilyInfo {
  const datas = Array.from({ length: cfg.systems.database.familySeeds }, (_, i) => seedToDataSet(i + 1, cfg));
  return familyInfo(datas.map((d) => s.realize(d, cfg)), datas);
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
 * on/off and choice options (numbers at their defaults), under both the System and the Evolver
 * score, in every data family: every combination is applied, and those that differ only in linear
 * weights (bonus/penalty on/off and strengths) collapse to one. These are the setups the bundle
 * stores, so every toggle combination ranks without scoring anything.
 */
export function structuralSetups(cfg: Config, families: readonly DataFamily[] = cfg.systems.database.families): { signature: string; values: Record<string, OptionValue>; family: DataFamily; cfg: Config }[] {
  const switches = SCORING_OPTIONS.filter((o) => o.kind.type !== 'number');
  const out = new Map<string, { signature: string; values: Record<string, OptionValue>; family: DataFamily; cfg: Config }>();
  const rec = (i: number, v: Record<string, OptionValue>): void => {
    if (i === switches.length) {
      for (const family of families)
        for (const system of [true, false]) {
          const c = scoreKindCfg(familyCfg(databaseCfg(applyScoringValues(cfg, v)), family), system);
          const signature = structuralSignature(c);
          if (!out.has(signature)) out.set(signature, { signature, values: { ...v }, family, cfg: c });
        }
      return;
    }
    const o = switches[i]!;
    const vals: OptionValue[] = o.kind.type === 'toggle' ? [true, false] : o.kind.type === 'choice' ? o.kind.choices.map((c) => c.value) : [];
    for (const x of vals) rec(i + 1, { ...v, [o.id]: x });
  };
  rec(0, { ...defaultScoringValues() });
  return [...out.values()];
}

