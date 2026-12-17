// src/core/systems/census.ts
//
// The SYSTEM CENSUS (design doc §Census): score a set of systems across many datasets, so quirks of
// one dataset average out, and report
//   1. RANKING — each system's mean total (± sd), how often it ranks first, its mean rank;
//   2. SEPARATION — for every score term and every reading, the average gap between the BASELINE
//      system (bars by default) and each rival: which terms and readings make the baseline win.
// (3, the weight sweep, is a later build step and will consume this same machinery.)
//
// The census is a GENERATOR over datasets (`censusSteps`), so the Systems tab can run it in slices
// with a progress bar while `npm run census` (scripts/census.ts) simply drains it — one code path,
// two front ends (CLAUDE.md principle II). Every number is scoreExact's; term gaps come from
// core/terms.termsOf, which sums exactly to the total.

import type { Config } from '../../config';
import { seedToDataSet } from '../data';
import { carriers } from '../measurements/registry';
import { scoreExact, type Breakdown } from '../score';
import { termsOf, termsOfRaw } from '../terms';
import { linearWeights, rank, structuralSignature, type ScoreDbData } from './scoreDb';
import type { RepSystem } from './system';

export interface CensusOptions {
  systems: readonly RepSystem[];
  /** The system every rival is compared against (default: the first system). */
  baselineId?: string;
  dataSeeds: readonly number[];
  cfg: Config;
}

export interface RankingRow {
  systemId: string;
  name: string;
  mean: number;
  sd: number;
  /** Fraction of datasets on which this system had the highest total (ties shared). */
  winRate: number;
  meanRank: number;
  /** Half-width of the 95% interval of `mean` (reports built from the score database). */
  pm?: number;
  /** The system's rank bin in the whole database (reports built from the score database). */
  bin?: number;
}

export interface GapRow {
  key: string;
  label: string;
  /** Mean over datasets of (baseline − rival). Positive = the baseline gains here. */
  gap: number;
}

export interface RivalSeparation {
  rivalId: string;
  name: string;
  totalGap: number;
  terms: GapRow[];
  /** Reading × relation cells: key = `${relation}:${carrierId}`. */
  readings: GapRow[];
}

export interface CensusReport {
  datasets: number;
  baselineId: string;
  ranking: RankingRow[];
  separation: RivalSeparation[];
}

export interface CensusProgress {
  done: number;
  total: number;
}

/** q of a reading for a relation in a breakdown (0 when the relation doesn't score it). */
function qOf(bd: Breakdown, relation: string, id: string): number {
  return bd.relations.find((r) => r.key === relation)?.carriers.find((c) => c.id === id)?.q ?? 0;
}

/** Run the census one dataset per step; the generator's return value is the report. */
export function* censusSteps(opts: CensusOptions): Generator<CensusProgress, CensusReport, void> {
  const { systems, dataSeeds, cfg } = opts;
  if (systems.length === 0) throw new Error('census: no systems');
  const baselineId = opts.baselineId ?? systems[0]!.id;
  const baseIdx = systems.findIndex((s) => s.id === baselineId);
  if (baseIdx < 0) throw new Error(`census: baseline ${baselineId} is not among the systems`);
  const readingIds = carriers(cfg).map((c) => ({ id: c.id, label: c.label }));
  const relations = ['sales', 'order'];

  const totals: number[][] = systems.map(() => []);
  const wins = systems.map(() => 0);
  const rankSum = systems.map(() => 0);
  // per rival: Σ term gaps and Σ reading gaps
  const termSum = systems.map(() => new Map<string, { label: string; sum: number }>());
  const readSum = systems.map(() => new Map<string, { label: string; sum: number }>());

  for (let d = 0; d < dataSeeds.length; d++) {
    const data = seedToDataSet(dataSeeds[d]!, cfg); // the cfg's data family
    const bds = systems.map((s) => scoreExact(s.realize(data, cfg), data, cfg));
    const t = bds.map((b) => b.total);
    t.forEach((x, i) => totals[i]!.push(x));
    const best = Math.max(...t);
    const nBest = t.filter((x) => x === best).length;
    t.forEach((x, i) => {
      if (x === best) wins[i]! += 1 / nBest;
      rankSum[i]! += 1 + t.filter((y) => y > x).length;
    });
    const base = bds[baseIdx]!;
    const baseTerms = new Map(termsOf(base).map((x) => [x.key, x]));
    bds.forEach((bd, i) => {
      if (i === baseIdx) return;
      for (const term of termsOf(bd)) {
        const e = termSum[i]!.get(term.key) ?? { label: term.label, sum: 0 };
        e.sum += (baseTerms.get(term.key)?.value ?? 0) - term.value;
        termSum[i]!.set(term.key, e);
      }
      for (const rel of relations)
        for (const r of readingIds) {
          const key = `${rel}:${r.id}`;
          const e = readSum[i]!.get(key) ?? { label: `${rel === 'sales' ? 'values' : 'order'} via ${r.label}`, sum: 0 };
          e.sum += qOf(base, rel, r.id) - qOf(bd, rel, r.id);
          readSum[i]!.set(key, e);
        }
    });
    yield { done: d + 1, total: dataSeeds.length };
  }

  const n = dataSeeds.length;
  const ranking: RankingRow[] = systems
    .map((s, i) => {
      const xs = totals[i]!;
      const mean = xs.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
      return { systemId: s.id, name: s.name, mean, sd, winRate: wins[i]! / n, meanRank: rankSum[i]! / n };
    })
    .sort((a, b) => b.mean - a.mean);
  const baseMean = ranking.find((r) => r.systemId === baselineId)!.mean;
  const separation: RivalSeparation[] = systems
    .map((s, i) => ({ s, i }))
    .filter(({ i }) => i !== baseIdx)
    .map(({ s, i }) => ({
      rivalId: s.id,
      name: s.name,
      totalGap: baseMean - ranking.find((r) => r.systemId === s.id)!.mean,
      terms: [...termSum[i]!.entries()]
        .map(([key, e]) => ({ key, label: e.label, gap: e.sum / n }))
        .filter((g) => Math.abs(g.gap) > 1e-12),
      readings: [...readSum[i]!.entries()]
        .map(([key, e]) => ({ key, label: e.label, gap: e.sum / n }))
        .filter((g) => Math.abs(g.gap) > 1e-12),
    }));
  return { datasets: n, baselineId, ranking, separation };
}

/** Drain the generator (CLI, tests). */
export function runCensus(opts: CensusOptions): CensusReport {
  const it = censusSteps(opts);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Seeds 1..n — the default dataset set (config.systems.censusDatasets). */
export function defaultSeeds(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}

/** Readings that separate the baseline from MOST rivals: per reading×relation, the number of
 *  rivals it beats by ≥ `margin` in q, and the mean gap. Sorted by count, then gap. This is the
 *  direct answer to "which measurements support the baseline specifically". */
export function distinctiveReadings(rep: CensusReport, margin = 0.1): { key: string; label: string; rivals: number; meanGap: number }[] {
  const acc = new Map<string, { label: string; rivals: number; sum: number }>();
  for (const r of rep.separation)
    for (const g of r.readings) {
      const e = acc.get(g.key) ?? { label: g.label, rivals: 0, sum: 0 };
      if (g.gap >= margin) e.rivals += 1;
      e.sum += g.gap;
      acc.set(g.key, e);
    }
  const nR = Math.max(1, rep.separation.length);
  return [...acc.entries()]
    .map(([key, e]) => ({ key, label: e.label, rivals: e.rivals, meanGap: e.sum / nR }))
    .filter((x) => x.rivals > 0)
    .sort((a, b) => b.rivals - a.rivals || b.meanGap - a.meanGap);
}

/**
 * The census from the SCORE DATABASE (Gabriel 2026-12-17: the Systems tab takes its scoring options
 * and its score data from the database): the ranking (mean, sd, ±95%, wins among these systems)
 * and the per-term separation, recombined from the stored raw terms under cfg's linear weights —
 * the very numbers the Database tab ranks by. Reading × relation gaps are not stored, so
 * `readings` is empty; a census run on the same setup and datasets supplies them. Only datasets
 * every system has been scored on count. `binOf` gives each system's bin in the whole database.
 */
export function censusFromDb(db: ScoreDbData, opts: CensusOptions & { binOf?: ReadonlyMap<string, number> }): CensusReport {
  const { systems, dataSeeds, cfg } = opts;
  if (systems.length === 0) throw new Error('census: no systems');
  const baselineId = opts.baselineId ?? systems[0]!.id;
  if (!systems.some((s) => s.id === baselineId)) throw new Error(`census: baseline ${baselineId} is not among the systems`);
  const t = db.setups[structuralSignature(cfg)];
  const seeds = dataSeeds.filter((seed) => systems.every((s) => t?.entries[s.id]?.[seed]));
  if (!seeds.length) throw new Error('census: no dataset is scored for every system under this setup');
  const w = linearWeights(cfg);
  const rows = rank(db, cfg, systems, seeds, w);
  // mean rank among these systems
  const rankSum = new Map(systems.map((s) => [s.id, 0]));
  const terms = new Map(systems.map((s) => [s.id, seeds.map((seed) => termsOfRaw(t!.entries[s.id]![seed]!, w))]));
  seeds.forEach((_, d) => {
    const tot = systems.map((s) => terms.get(s.id)![d]!.reduce((a, x) => a + x.value, 0));
    systems.forEach((s, i) => rankSum.set(s.id, rankSum.get(s.id)! + 1 + tot.filter((y) => y > tot[i]!).length));
  });
  const n = seeds.length;
  const ranking: RankingRow[] = rows.map((r) => ({
    systemId: r.systemId,
    name: r.name,
    mean: r.mean,
    sd: r.sd,
    winRate: r.winRate,
    meanRank: rankSum.get(r.systemId)! / n,
    pm: r.pm,
    ...(opts.binOf?.has(r.systemId) ? { bin: opts.binOf.get(r.systemId)! } : {}),
  }));
  const baseMean = ranking.find((r) => r.systemId === baselineId)!.mean;
  const base = terms.get(baselineId)!;
  const separation: RivalSeparation[] = systems
    .filter((s) => s.id !== baselineId)
    .map((s) => {
      const sum = new Map<string, { label: string; sum: number }>();
      terms.get(s.id)!.forEach((ts, d) => {
        const b = new Map(base[d]!.map((x) => [x.key, x]));
        for (const x of ts) {
          const e = sum.get(x.key) ?? { label: x.label, sum: 0 };
          e.sum += (b.get(x.key)?.value ?? 0) - x.value;
          sum.set(x.key, e);
        }
      });
      return {
        rivalId: s.id,
        name: s.name,
        totalGap: baseMean - ranking.find((r) => r.systemId === s.id)!.mean,
        terms: [...sum.entries()].map(([key, e]) => ({ key, label: e.label, gap: e.sum / n })).filter((g) => Math.abs(g.gap) > 1e-12),
        readings: [],
      };
    });
  return { datasets: n, baselineId, ranking, separation };
}
