// src/core/systems/scoreDb.ts
//
// THE SYSTEM SCORE DATABASE (user request 2026-12-05: "build up a broad database of system
// (average) scores, so eventually I can toggle the various factors and see how it re-ranks the
// systems … in principle even for the different weights … and globally select weight sets learned
// for various ends").
//
// The score splits exactly into two kinds of dependence on the scoring setup:
//
//   • LINEAR weights — each bonus and penalty enters the total as weight × raw value:
//         total = Σ_R relation(R) + Σ_b w_b · raw_b − Σ_p w_p · raw_p
//     so storing the RAW values once lets ANY setting of these weights re-rank instantly.
//   • STRUCTURAL settings — everything else that the static score reads (rung weights, tolerances,
//     aggregation, which readings are on, …). Changing one changes the raw values themselves, so
//     the database keeps one table per structural setup, keyed by its signature.
//
// Settings the static score never reads (the optimizer, annealing, seeds, the UI) are left out of
// the signature, so toggling them never invalidates anything. Leaving something IN that does not
// matter only costs a cache miss; leaving out something that matters would be a silent error, so
// the exclusion list is explicit and short, and a test pins that the recombined total equals a
// fresh scoreExact under random linear weights.

import { leaderBins } from './bins';
import type { Config } from '../../config';
import type { DataSet } from '../data';
import { seedToDataSet } from '../data';
import type { Figure } from '../figure';
import { BONUSES } from '../bonuses/registry';
import { PENALTIES } from '../penalties/registry';
import { scoreExact, type Breakdown } from '../score';
import type { RepSystem } from './system';

/** The linear weights, by stable key ('bonus:coincidence', 'pen:offPageInk', …). */
export type LinearWeights = Record<string, number>;

/** One system on one dataset, unweighted: the relation aggregates and every bonus/penalty raw. */
export interface RawTerms {
  rel: Record<string, number>;
  raw: Record<string, number>;
  /** The BASELINE per relation (Breakdown.relations[].carried: "carried at least once"). Not a term
   *  of the total; absent in tables scored before 2026-12-18. */
  carried?: Record<string, number>;
}

/** The keys of every linear weight, in display order. */
export const LINEAR_KEYS: readonly string[] = [...BONUSES.map((b) => `bonus:${b.name}`), ...PENALTIES.map((p) => `pen:${p.name}`)];

export function linearWeights(cfg: Config): LinearWeights {
  const w: LinearWeights = {};
  for (const b of BONUSES) w[`bonus:${b.name}`] = b.weight(cfg);
  for (const p of PENALTIES) w[`pen:${p.name}`] = p.weight(cfg);
  return w;
}

/** A copy of cfg with the linear weights replaced (unknown keys ignored). */
export function withLinearWeights(cfg: Config, w: LinearWeights): Config {
  const c = structuredClone(cfg);
  for (const [k, v] of Object.entries(w)) {
    if (!Number.isFinite(v)) continue;
    if (k === 'bonus:coincidence') c.bonuses.coincidence.weight = v;
    else if (k === 'bonus:inkedFraction') c.bonuses.inkedFraction.weight = v;
    else if (k.startsWith('pen:') && k.slice(4) in c.penalties) (c.penalties as Record<string, unknown>)[k.slice(4)] = v;
  }
  return c;
}

/** The setup the database scores under: cfg with every linear weight switched on (1), so every
 *  raw value is actually computed (a bonus at weight 0 is skipped, the house convention). */
export function dbScoringCfg(cfg: Config): Config {
  return withLinearWeights(cfg, Object.fromEntries(LINEAR_KEYS.map((k) => [k, 1])));
}

/** Top-level config blocks the STATIC score never reads (optimizer, schedules, seeds, UI). */
const NON_SCORING = new Set([
  'anneal',
  'adam',
  'evolve',
  'converge',
  'figureInit',
  'seeds',
  'gradcheck',
  'diagnose',
  'lbfgs',
  'basinhop',
  'optimizer',
  'stepsPerFrame',
  'ui',
  'cases', // which figures a case study draws and how many datasets it averages (core/cases)
  // the visual-strategy model (core/vision) is not read by the static score; when its cost becomes
  // a scoring term (stage 6) the parameters that term reads must leave this list
  'vision',
]);

/** The structural signature: everything the static score (and a system's redraw) reads, except
 *  the linear weights. Two setups with equal signatures produce identical RawTerms. */
export function structuralSignature(cfg: Config): string {
  const c = dbScoringCfg(cfg) as unknown as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  for (const k of Object.keys(c).sort()) if (!NON_SCORING.has(k)) kept[k] = c[k];
  // the census size is a UI default, the enumeration knobs decide which systems are FOUND and the
  // sweep knobs how weights are LEARNED — none is part of what a score means
  if (kept.systems) kept.systems = { ...(kept.systems as Record<string, unknown>), censusDatasets: undefined, enumerate: undefined, sweep: undefined, constraints: undefined, gallery: undefined, database: undefined };
  const json = JSON.stringify(kept, (_k, v: unknown) => (v instanceof Float64Array ? Array.from(v) : v));
  let h = 5381;
  for (let i = 0; i < json.length; i++) h = ((h << 5) + h + json.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Split a breakdown scored under dbScoringCfg into unweighted parts. */
export function rawTermsOf(bd: Breakdown): RawTerms {
  const rel: Record<string, number> = {};
  const carried: Record<string, number> = {};
  for (const r of bd.relations) {
    rel[r.key] = r.aggregated;
    carried[r.key] = r.carried ?? 0;
  }
  const raw: Record<string, number> = {};
  raw['bonus:coincidence'] = bd.bonuses.relationCoin.reduce((a, r) => a + r.value, 0);
  raw['bonus:inkedFraction'] = bd.bonuses.inkedFraction ? bd.bonuses.inkedFraction.relations.reduce((a, r) => a + r.value, 0) : 0;
  for (const p of bd.penalties) raw[`pen:${p.name}`] = p.value;
  return { rel, raw, carried };
}

/** The total under linear weights w (exactly Breakdown.total under withLinearWeights(cfg, w)). */
export function recombine(t: RawTerms, w: LinearWeights): number {
  // Summed in SORTED key order, so the result is bit-identical however the terms were stored
  // (storage packs keys sorted; a fresh breakdown lists relations in data order).
  let s = 0;
  for (const k of Object.keys(t.rel).sort()) s += t.rel[k]!;
  for (const k of Object.keys(t.raw).sort()) {
    const v = t.raw[k]!;
    const wk = w[k] ?? 0;
    if (wk === 0) continue;
    s += k.startsWith('pen:') ? -wk * v : wk * v;
  }
  return s;
}

/** The baseline of one cell: Σ_R carried(R) — how many relations it carries — or NaN when the
 *  table predates the baseline. */
export function baselineOf(t: RawTerms): number {
  if (!t.carried) return NaN;
  let s = 0;
  for (const k of Object.keys(t.carried).sort()) s += t.carried[k]!;
  return s;
}

/** Score one system on one dataset for the database. */
export function rawTermsFor(fig: Figure, data: DataSet, cfg: Config): RawTerms {
  return rawTermsOf(scoreExact(fig, data, dbScoringCfg(cfg)));
}

// ── the database ───────────────────────────────────────────────────────────────

export interface SetupTable {
  signature: string;
  /** When the table was started (ms). */
  createdAt: number;
  /** systemId → data seed → raw terms. */
  entries: Record<string, Record<string, RawTerms>>;
}

export interface ScoreDbData {
  version: 1;
  setups: Record<string, SetupTable>;
}

export const emptyDb = (): ScoreDbData => ({ version: 1, setups: {} });

export interface RankRow {
  systemId: string;
  name: string;
  /** Datasets this system has entries for (of those asked). */
  n: number;
  mean: number;
  sd: number;
  /** Fraction of the COMMON datasets on which this system scores highest. */
  winRate: number;
  /** Half-width of the 95% interval of `mean` (Student t over the n datasets; 0 when n < 2). */
  pm: number;
  /** True when this system's lead over the NEXT is within noise: the 95% interval of their PAIRED
   *  per-dataset difference (same datasets, so dataset difficulty cancels) contains 0. Gabriel
   *  (2026-12-13): "we can't read too much off of fine order here" — near-ties show as ties. */
  tiesNext: boolean;
  /** Mean baseline over the datasets (Σ_R carried(R): how many relations it carries at least once);
   *  NaN when its table predates the baseline. */
  baseline: number;
  /** Rank bin (bins.ts leaderBins, config systems.database.bins): systems in one bin cannot be
   *  told apart from its leader on these datasets; every system in bin k+1 is shown worse than the
   *  leader of bin k. */
  bin: number;
}

/** Two-sided 95% Student t quantile for `df` degrees of freedom (normal beyond 30). */
export function t975(df: number): number {
  const T = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  if (df < 1) return Infinity;
  return df <= 30 ? T[df - 1]! : 1.96;
}

/** Half-width of the 95% interval of the mean of `v` (sample SD, Student t); 0 below 2 values. */
export function halfWidth95(v: readonly number[]): number {
  const n = v.length;
  if (n < 2) return 0;
  const m = v.reduce((a, b) => a + b, 0) / n;
  const s = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return (t975(n - 1) * s) / Math.sqrt(n);
}

/** Datasets missing for each system under the setup (what a fill must compute). */
export function missing(db: ScoreDbData, cfg: Config, systems: readonly RepSystem[], seeds: readonly number[]): { system: RepSystem; seed: number }[] {
  const t = db.setups[structuralSignature(cfg)];
  const out: { system: RepSystem; seed: number }[] = [];
  for (const s of systems) for (const seed of seeds) if (!t?.entries[s.id]?.[seed]) out.push({ system: s, seed });
  return out;
}

/**
 * Fill the database for (systems × seeds) under cfg's structural setup, yielding progress. Only
 * missing cells are computed; existing ones are reused (so the database only ever grows).
 */
export function* fillSteps(
  db: ScoreDbData,
  cfg: Config,
  systems: readonly RepSystem[],
  seeds: readonly number[],
  now: () => number = Date.now,
): Generator<{ done: number; total: number }, void, void> {
  const sig = structuralSignature(cfg);
  const todo = missing(db, cfg, systems, seeds);
  const table = (db.setups[sig] ??= { signature: sig, createdAt: now(), entries: {} });
  const data = new Map<number, DataSet>();
  let done = 0;
  for (const { system, seed } of todo) {
    let d = data.get(seed);
    if (!d) data.set(seed, (d = seedToDataSet(seed, cfg)));
    const fig = system.realize(d, cfg);
    (table.entries[system.id] ??= {})[seed] = rawTermsFor(fig, d, cfg);
    yield { done: ++done, total: todo.length };
  }
}

/** How rank() reads the stored cells. */
export interface RankOptions {
  /** 'score' (default): the total; 'baseline': only Σ_R carried(R) ("carried at least once"). */
  by?: 'score' | 'baseline';
  /** Leave out systems whose mean baseline is below this FRACTION of the relations (a system
   *  whose table predates the baseline is kept: it cannot be judged). */
  minBaseline?: number | undefined;
}

/** The baseline rule a setup asks for (config systems.database.baseline): the fraction of the
 *  relations a system must carry on average to be ranked, or undefined when it is not required. */
export function baselineRule(cfg: Config): number | undefined {
  const b = cfg.systems.database.baseline;
  return b?.required ? b.min : undefined;
}

/** Rank systems from the database under cfg (its structural setup AND its linear weights, or the
 *  override `w`). Systems with no entries are left out. */
export function rank(
  db: ScoreDbData,
  cfg: Config,
  systems: readonly RepSystem[],
  seeds: readonly number[],
  w: LinearWeights = linearWeights(cfg),
  opts: RankOptions = {},
): RankRow[] {
  const t = db.setups[structuralSignature(cfg)];
  if (!t) return [];
  const totals = new Map<string, Map<number, number>>();
  const baselines = new Map<string, number>();
  for (const s of systems) {
    const m = new Map<number, number>();
    let bSum = 0;
    let bN = 0;
    let nRel = 0;
    for (const seed of seeds) {
      const r = t.entries[s.id]?.[seed];
      if (!r) continue;
      const b = baselineOf(r);
      nRel = r.carried ? Object.keys(r.carried).length : 0;
      bSum += b;
      bN++;
      m.set(seed, opts.by === 'baseline' ? b : recombine(r, w));
    }
    if (!m.size) continue;
    const baseline = bSum / bN;
    if (opts.minBaseline !== undefined && nRel > 0 && baseline < opts.minBaseline * nRel) continue; // NaN (unknown) stays
    if (opts.by === 'baseline' && Number.isNaN(baseline)) continue; // nothing to rank it by
    totals.set(s.id, m);
    baselines.set(s.id, baseline);
  }
  const ids = [...totals.keys()];
  const common = seeds.filter((seed) => ids.every((id) => totals.get(id)!.has(seed)));
  const wins = new Map(ids.map((id) => [id, 0]));
  for (const seed of common) {
    let best = ids[0]!;
    for (const id of ids) if (totals.get(id)!.get(seed)! > totals.get(best)!.get(seed)!) best = id;
    wins.set(best, wins.get(best)! + 1);
  }
  const rows: RankRow[] = ids
    .map((id) => {
      const v = [...totals.get(id)!.values()];
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      return {
        systemId: id,
        name: systems.find((s) => s.id === id)!.name,
        n: v.length,
        mean,
        sd,
        winRate: common.length ? wins.get(id)! / common.length : 0,
        pm: halfWidth95(v),
        baseline: baselines.get(id)!,
        tiesNext: false,
        bin: 0,
      };
    })
    .sort((a, b) => b.mean - a.mean || a.systemId.localeCompare(b.systemId));
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = totals.get(rows[i]!.systemId)!;
    const b = totals.get(rows[i + 1]!.systemId)!;
    const diff = seeds.filter((seed) => a.has(seed) && b.has(seed)).map((seed) => a.get(seed)! - b.get(seed)!);
    const m = diff.length ? diff.reduce((x, y) => x + y, 0) / diff.length : 0;
    rows[i]!.tiesNext = diff.length < 2 || Math.abs(m) <= halfWidth95(diff);
  }
  const bins = leaderBins(rows.map((r) => r.systemId), totals, cfg.systems.database.bins);
  for (const r of rows) r.bin = bins.get(r.systemId)!;
  return rows;
}
