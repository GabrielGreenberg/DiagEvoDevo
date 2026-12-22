// src/core/score.ts
//
// The total score v2 (CONCEPT.md §§6,8; handoffs/2026-07-01-scoring-v2-design.md):
//
//   cell   q_m(R) = salience(c_m) · Σ_rungs w_r·F_r(c_m, v_R) / maxRung(R)      ∈ [0,1]
//   relation(R)   = (1/β) · log( mean_m exp(β·q_m(R)) )                          ∈ [0,1]  (LSE)
//                   (matchBonus=false: softmax-weighted mean instead — best carrier only)
//   reward        = Σ_R relation(R)                                              ∈ [0, #relations]
//   penalty       = w_ink · mean_m [ salience(c_m)·(1 − smoothmax_R q_m(R)) ] + other registered terms
//   bonus         = w_coin · Σ_R LSE_pairs[ eq(c_m1,c_m2) · q_m1^p · q_m2^p ]    (coincidence, §config)
//   S             = reward + bonus − penalty ;   quality = reward / #relations (bonus shown separately)
//
// with m ranging over the DEDUPED distinct carriers (measurements/registry.carriers), each extracted
// exactly ONCE per eval and reused across relations. The LSE replaces v1's flat sum (audit: linear
// summing made "everything ∝ value" mush the optimum); salience is the reader-resolution gate
// (sub-legible carriers earn ~0 and aren't worth ink); the data-ink term charges for salient
// variation that carries nothing.
//
// The COINCIDENCE bonus (config.bonuses.coincidence, 2026-07-02) rewards ARRANGED equality: pairs
// of a relation's commensurable carriers, same unit class AND same angleKind (sorted census), that
// the figure makes return the SAME
// number in the SAME page units (grounded vertical bars: upper-y ≡ |rise| ≡ length). Pairs reuse the
// already-extracted carrier vectors and the already-computed cells q — no re-extraction — and eq is
// cached per carrier pair across relations (sales' pairs are a subset of order's). weight = 0 skips
// the term entirely: no pair nodes on the tape, total stays bit-exactly reward − penalty.
//
// STRONG mode (config.bonuses.coincidence.mode, 2026-07-03; CONCEPT §7): the same-ink-path version.
//   pairScore = eq · strongOverlap(m1,m2) · q1^p · q2^p,  strongOverlap = mean_i( ov_i · g_i )
// with ov_i the smooth orientation-symmetric overlap of the two readings' MEASUREMENT PATHS on
// item i and g_i the ink gate (per item, or the figure's G with an ink-weighted mean under
// inkScope 'figure' — measurements/paths.ts strongOverlap). Strong =
// weak × alignment × ink: it tells an AXIS (identity by construction) from a COLLAPSE (identity by
// degeneration — the dot-plot / mid-anchor traps of the weak version). Pairs with no linear
// ink-path (angle class) keep the weak formula. The overlap is computed ONCE per unordered pair
// and cached across relations, exactly like eq; mode 'weak' builds a bit-identical tape to v2.2.
//
// FIXED scoring (config.scoring = 'fixed') collapses each relation to its single configured carrier,
// scored with the SAME v2 ladder + salience (LSE over one cell = the cell) — kept for comparability.
//
// BONUSES are registered terms (core/bonuses/registry.ts, 2026-12-04 refactor) — the mirror of the
// penalty registry: each bonus file owns its Value and exact twins; score.ts builds the shared
// context (cells, candidate lists, the per-eval PathCache) and folds the weighted terms in.
//
// Two paths: scoreValue (differentiable, the optimizer's objective) and scoreExact (plain numbers +
// the per-relation / per-carrier breakdown for the panel). The only deliberate value-fork is the
// ordinal rung (legibility-floored logistic surrogate vs exact Kendall τ).

import { Value, val, add, sub, mul, div, pow } from './autograd/engine';
import { variance, wvariance, mean } from './autograd/ops';
import { varianceN, wvarianceN, meanN } from './statsN';
import { config, type Config } from '../config';
import type { DataSet } from './data';
import type { Figure } from './figure';
import type { Page, PositedFrame } from './frame';
import { pageFromConfig, frameFromConfig } from './frame';
import { commensurability } from './scale';
import type { ScaleType } from './scale';
import { REGISTRY, carriers, carrierFor, type Carrier } from './measurements/registry';
import {
  rewardValue,
  rewardExact,
  maxRewardFor,
  thetaFor,
  spreadFloorFor,
  passMark,
  type RungName,
} from './fidelity/rungs';
import {
  lseMean,
  lseMeanN,
  softmaxMean,
  softmaxMeanN,
  looksAggregate,
  looksAggregateN,
  fOrdExact,
} from './fidelity/ladder';
import {
  totalPenaltyValue,
  totalPenaltyExact,
  type PenaltyContext,
  type PenaltyTermExact,
  type CellQValue,
  type CellQExact,
} from './penalties/registry';
import {
  dataRelations,
  makeContext,
  type DataRelation,
  type AssignmentMap,
  type AssignmentPolicy,
} from './assignment';
import { PathCacheValue, PathCacheExact } from './pathCache';
import { itemVisibilityExact, itemVisibilityValue, occlusionOf } from './occlusion';
import { unwrapAtGapN, unwrapAtGapV } from './fidelity/circular';
import {
  BONUSES,
  emptyBonusBreakdown,
  type BonusBreakdown,
  type BonusContextExact,
  type BonusContextValue,
  type BonusName,
} from './bonuses/registry';

/** The distinct carriers a relation is scored against, per the scoring mode. May be EMPTY when the
 *  carrier toggles (cfg.carriers.disabled) exclude everything commensurable — the relation then
 *  contributes 0 reward (lseMean over the empty set is 0 by definition, no NaN), and quality keeps
 *  its #relations denominator: turning off everything value-readable honestly zeroes value. */
export function carriersFor(rel: DataRelation, all: readonly Carrier[], cfg: Config = config): Carrier[] {
  if (cfg.scoring === 'fixed') {
    return [carrierFor(cfg.fixedCarriers[rel.key], all)]; // toggles never remove a fixed carrier (registry guard)
  }
  return all.filter((c) => commensurability(rel.type, c.stamp)); // comprehensive: the deduped matrix
}

/** A reference single-carrier map, so map-based penalties (economy) compute sanely in any mode. */
function referenceMap(cfg: Config): AssignmentMap {
  return new Map([
    ['sales', cfg.fixedCarriers.sales],
    ['order', cfg.fixedCarriers.order],
  ]);
}

// ── salience (CONCEPT §6 v2: the reader-resolution gate) ────────────────────────

/** Whether a carrier's linear statistics read it on its circle (config angles.unwrapAtGap). */
const onCircle = (car: Carrier, cfg: Config): boolean => car.unitClass === 'angle' && cfg.angles.unwrapAtGap;
/** The visibility gate's sharpness k (config salience.sharpness); a config written before the
 *  field existed gets the default, never NaN. */
export const sharpnessOf = (cfg: Config): number => cfg.salience.sharpness ?? config.salience.sharpness;

/** s(c) = Var(c)/(Var(c)+θ²), differentiable. θ per the carrier's unit class.
 *  W3.2 radius gate: with per-item visibility weights (angle carriers) the variance is WEIGHTED
 *  and the whole gate scales by the mean visibility — an all-invisible carrier (every bearing
 *  anchored at the origin / zero-length ink) has salience → 0, the θ_ink collapse-killer
 *  semantics. At w ≡ 1 both factors reduce exactly to the unweighted form. */
function salienceValue(c0: Value[], theta: number, w?: Value[], circle = false, k = 1): Value {
  // an angle's spread is read on its circle, from its widest gap (fidelity/circular.ts)
  const c = circle ? unwrapAtGapV(c0) : c0;
  if (!w) return gateValue(variance(c), theta, k);
  return mul(mean(w), gateValue(wvariance(c, w), theta, k));
}

/** The visibility gate on a spread: g(V) = ρᵏ/(1+ρᵏ), ρ = V/θ² (config salience.sharpness = k).
 *  k = 1 is the original V/(V+θ²), kept as that exact expression (bit-for-bit). Larger k keeps
 *  θ as the just-legible point (g = ½ at V = θ²) but saturates: a clearly visible reading counts
 *  fully, so spread beyond legibility — how much page a layout happens to use — earns nothing. */
export function gateValue(v: Value, theta: number, k: number): Value {
  if (k === 1) return div(v, add(v, val(theta * theta)));
  const rk = pow(div(v, val(theta * theta)), k);
  return div(rk, add(val(1), rk));
}

/** Exact twin of gateValue. */
export function gateExact(v: number, theta: number, k: number): number {
  if (k === 1) return v / (v + theta * theta);
  const rk = Math.pow(v / (theta * theta), k);
  return rk / (1 + rk);
}

/** Exact twin. */
function salienceExact(c0: ArrayLike<number>, theta: number, w?: ArrayLike<number>, circle = false, k = 1): number {
  const c = circle ? unwrapAtGapN(c0) : c0;
  if (!w) return gateExact(varianceN(c), theta, k);
  return meanN(w) * gateExact(wvarianceN(c, w), theta, k);
}

// ── relation aggregation (config.aggregation.matchBonus / .unit) ───────────────

/** matchBonus=true: mean-form LSE (correlational doubling credited — strictly monotone);
 *  false: best-carrier-only softmax-weighted mean (see the config comment for its trade-offs).
 *  looksW (config.aggregation.unit = 'looks' only, matchBonus branch only): the per-carrier
 *  look-multiplicity weights c_i = 1/(1 + Σ ov) — the caller passes them ONLY in looks mode, so
 *  the default dispatch is the literal certified code path (same calls, same nodes). With
 *  matchBonus=false the unit is a documented no-op (config comment) and looksW is never built. */
function aggregateValue(qs: Value[], cfg: Config, looksW?: Value[]): Value {
  if (!cfg.aggregation.matchBonus) return softmaxMean(qs, cfg.aggregation.beta);
  if (looksW === undefined) return lseMean(qs, cfg.aggregation.beta);
  return looksAggregate(qs, looksW, cfg.aggregation.beta, cfg.aggregation.looks.residue, cfg.aggregation.looks.betaHi);
}

/** Exact twin of aggregateValue. */
function aggregateExact(qs: ArrayLike<number>, cfg: Config, looksW?: ArrayLike<number>): number {
  if (!cfg.aggregation.matchBonus) return softmaxMeanN(qs, cfg.aggregation.beta);
  if (looksW === undefined) return lseMeanN(qs, cfg.aggregation.beta);
  return looksAggregateN(qs, looksW, cfg.aggregation.beta, cfg.aggregation.looks.residue, cfg.aggregation.looks.betaHi);
}

// ── differentiable path ─────────────────────────────────────────────────────────

export interface ScoreValue {
  total: Value; // reward + bonuses − penalty (each bonus term absent from the tape at weight 0)
  reward: Value;
  penalty: Value;
  /** The coincidence bonus w_coin·Σ_R relationCoin(R). A detached val(0) when the weight is 0. */
  bonus: Value;
  /** The inked-fraction bonus w_ink·Σ_R relInk(R) (config.bonuses.inkedFraction). Present only
   *  when its weight is nonzero — at weight 0 the term builds no nodes and this field is absent
   *  (the default ScoreValue shape is unchanged). */
  inked?: Value;
}

interface CellStateValue {
  carrier: Carrier;
  c: Value[];
  /** W3.2: per-item visibility weights (angle carriers only; undefined = ungated). */
  w: Value[] | undefined;
  salience: Value;
  q: Map<string, Value>; // relation key → cell
}

export function scoreValue(
  leaves: Value[],
  data: DataSet,
  cfg: Config = config,
  frame: PositedFrame = frameFromConfig(cfg),
  page: Page = pageFromConfig(cfg),
): ScoreValue {
  const all = carriers(cfg);
  const perRel = dataRelations(data).map((rel) => ({ rel, cands: carriersFor(rel, all, cfg) }));

  // Extract EVERY distinct carrier once (perf + single source of truth). The cell map runs over the
  // full deduped set M(cfg) — NOT just each relation's candidates — because the data-ink penalty is
  // defined as mean_m over M(cfg) (spec): in FIXED mode the unassigned carriers must still pay for
  // salient meaningless variation (their q map stays empty ⇒ ink = salience·(1−0)). Relation LSEs
  // still run over the candidate subset only.
  const cells = new Map<string, CellStateValue>();
  // item visibility (core/occlusion.ts): every reading is read off items the reader must first see
  const V = itemVisibilityValue(leaves, cfg);
  for (const car of all) {
    const c = car.measurement.extractValue(leaves, frame, page);
    const w = car.measurement.visWeightsValue?.(leaves, cfg.salience.thetaBearing, frame);
    const s = salienceValue(c, thetaFor(car.unitClass, cfg, car.measurement.angleKind), w, onCircle(car, cfg), sharpnessOf(cfg));
    cells.set(car.id, {
      carrier: car,
      c,
      w,
      salience: V === null ? s : mul(V, s),
      q: new Map(),
    });
  }

  // The per-eval SHARED measurement-path machinery (core/pathCache.ts): one lazy MeasurementPaths
  // + one overlap per unordered pair, shared by the 'looks' weights and every bonus. At the
  // certified defaults the strong coincidence bonus is its only (and historical) builder.
  const useLooks = cfg.aggregation.unit === 'looks' && cfg.aggregation.matchBonus;
  const paths = new PathCacheValue(leaves, frame, page, cfg);
  // 'looks' multiplicity weights c_i = 1/(1 + Σ_{j≠i} ov(i,j)) over the SAME candidate list that
  // feeds the relation's qs (config.aggregation.unit comment). A null ink-path contributes ov = 0
  // — angle readings never collapse. ov is q-independent, so the array is cached per candidate
  // list (the two relations share nodes whenever their candidate sets agree, as under v1).
  const looksWCache = new Map<string, Value[]>();
  const looksWeightsFor = (cands: readonly Carrier[]): Value[] => {
    const ck = cands.map((c) => c.id).join('|');
    let ws = looksWCache.get(ck);
    if (ws === undefined) {
      ws = cands.map((a, i) => {
        let s: Value | null = null;
        for (let j = 0; j < cands.length; j++) {
          if (j === i) continue;
          const ov = paths.overlap(a, cands[j]!);
          if (ov !== null) s = s === null ? ov : add(s, ov);
        }
        return s === null ? val(1) : div(val(1), add(val(1), s));
      });
      looksWCache.set(ck, ws);
    }
    return ws;
  };

  let reward: Value = val(0);
  for (const { rel, cands } of perRel) {
    const v = Array.from(rel.datavec, (x) => val(x));
    const maxRung = maxRewardFor(rel.type, cfg) || 1;
    const qs: Value[] = [];
    for (const car of cands) {
      const cell = cells.get(car.id)!;
      const rw = rewardValue(cell.c, v, rel.type, cfg, car.unitClass, cell.w, car.measurement.angleKind);
      const q = mul(cell.salience, div(rw.total, val(maxRung)));
      cell.q.set(rel.key, q);
      qs.push(q);
    }
    reward = add(
      reward,
      useLooks ? aggregateValue(qs, cfg, looksWeightsFor(cands)) : aggregateValue(qs, cfg),
    );
  }

  // BONUSES (core/bonuses/registry.ts), in registry order, each skipped ENTIRELY at weight 0 (zero
  // tape nodes). Evaluated after the reward and before the penalties — the historical tape order.
  const bonusCtx: BonusContextValue = { cfg, perRel, cells, paths };
  const bonusTerms: { name: BonusName; weighted: Value }[] = [];
  for (const b of BONUSES) {
    const w = b.weight(cfg);
    if (w !== 0) bonusTerms.push({ name: b.name, weighted: b.value(bonusCtx, w) });
  }

  const cellQ: CellQValue[] = [...cells.values()].map((s) => ({
    id: s.carrier.id,
    carrier: s.carrier,
    line: onCircle(s.carrier, cfg) && cfg.dataInk.definition === 'surplus' ? unwrapAtGapV(s.c) : s.c,
    floor: spreadFloorFor(s.carrier.unitClass, cfg, s.carrier.measurement.angleKind),
    salience: s.salience,
    derived: s.carrier.derived,
    q: s.q,
  }));
  const ctx: PenaltyContext = {
    map: referenceMap(cfg),
    registry: REGISTRY,
    frame,
    page,
    data,
    cfg,
    cells: cellQ,
  };
  const penalty = totalPenaltyValue(leaves, ctx).total;
  // PINNED float association: total = ((reward − penalty) + b₁) + b₂ …, absent bonuses skipped —
  // at all-zero bonus weights the literal historical expression.
  let total = sub(reward, penalty);
  for (const t of bonusTerms) total = add(total, t.weighted);
  const out: ScoreValue = {
    total,
    reward,
    penalty,
    bonus: bonusTerms.find((t) => t.name === 'coincidence')?.weighted ?? val(0),
  };
  const inked = bonusTerms.find((t) => t.name === 'inkedFraction');
  if (inked) out.inked = inked.weighted;
  return out;
}

// ── exact path (display) ──────────────────────────────────────────────────────────

/** One carrier's row in a relation's breakdown (v2). */
export interface CarrierScore {
  id: string;
  label: string;
  stamp: ScaleType;
  aliases: readonly string[];
  salience: number; // ∈ [0,1): the reader-resolution gate
  q: number; // salience-gated, rung-normalized cell ∈ [0,1]
  signedTau: number; // 2·fOrdExact − 1 ∈ [−1,1]: direction display (↑/↓) for this relation's data
  rungs: { name: RungName; f: number }[];
  /** LOOKS mode only (config.aggregation.unit = 'looks'): this carrier's multiplicity weight
   *  c = 1/(1 + Σ ov) ∈ (0,1] in the relation's look-collapsed aggregate. Absent at the default
   *  'carriers' unit — the certified Breakdown shape is unchanged. */
  lookWeight?: number;
}

export interface RelationBreakdown {
  key: 'sales' | 'order';
  dataType: ScaleType;
  aggregated: number; // the aggregate ∈ [0,1] (LSE; softmax mean when matchBonus=false) — this relation's reward share
  carriers: CarrierScore[]; // sorted by q, best first
  /** The BASELINE: is this relation "carried at least once"? 1 − Πₘ(1 − salienceₘ·Π_r passMark(f_r)),
   *  the smooth OR over readings that pass every rung of the data type (config.strict's step on
   *  the RAW fidelities, so it reads the same under the Evolver and the System score). ∈ [0,1).
   *  Absent in breakdowns saved before 2026-12-18. */
  carried?: number;
  /** LOOKS mode only: Σ_i c_i — the relation's effective look count (a same-look cluster of k
   *  carriers contributes ≈ 1). Absent at the default 'carriers' unit. */
  effectiveLooks?: number;
}

export type { CoincidencePair, InkedFractionBreakdown, BonusBreakdown } from './bonuses/registry';

export interface Breakdown {
  total: number; // reward + bonuses.coincidence + bonuses.inkedFraction − penalty (each at weight ≠ 0)
  reward: number; // Σ_R relation(R) ∈ [0, #relations]
  /** Σ_R carried(R) ∈ [0, #relations]: how many relations some reading carries perfectly. Exact
   *  path only (a report, not an objective term). Absent in breakdowns saved before 2026-12-18. */
  baseline?: number;
  penalty: number;
  maxReward: number; // #relations (each relation aggregate contributes ≤ 1)
  quality: number; // reward / maxReward ∈ [0,1] (~0 for random figures: chance floors removed; bonus EXCLUDED)
  relations: RelationBreakdown[];
  penalties: PenaltyTermExact[];
  bonuses: BonusBreakdown; // the coincidence term, shown separately from reward/quality
  distinctCarriers: number; // ACTIVE deduped carrier count (14 under the v1 geometry, minus toggles)
  censusSize: number; // raw measurement census (24, sorted) — kept for the theory display
  /** Item visibility (core/occlusion.ts): V scales every salience; per item, the exposed fraction
   *  of its ink and its pass/fail visibility. All 1 when salience.occlusion is off. */
  itemVisibility?: { V: number; exposed: number[]; visible: number[] };
}

interface CellStateExact {
  carrier: Carrier;
  c: Float64Array;
  /** W3.2: per-item visibility weights (angle carriers only; undefined = ungated). */
  w: Float64Array | undefined;
  salience: number;
  q: Map<string, number>;
}

export function scoreExact(
  figure: Figure,
  data: DataSet,
  cfg: Config = config,
  frame: PositedFrame = frameFromConfig(cfg),
  page: Page = pageFromConfig(cfg),
): Breakdown {
  const all = carriers(cfg);
  const perRel = dataRelations(data).map((rel) => ({ rel, cands: carriersFor(rel, all, cfg) }));

  // Full deduped carrier set M(cfg), mirroring scoreValue (fixed mode: unassigned carriers still
  // enter the data-ink mean with an empty q map).
  const cells = new Map<string, CellStateExact>();
  const vis = itemVisibilityExact(figure, cfg);
  for (const car of all) {
    const c = car.measurement.extract(figure, frame, page);
    const w = car.measurement.visWeights?.(figure, cfg.salience.thetaBearing, frame);
    const s = salienceExact(c, thetaFor(car.unitClass, cfg, car.measurement.angleKind), w, onCircle(car, cfg), sharpnessOf(cfg));
    cells.set(car.id, {
      carrier: car,
      c,
      w,
      salience: occlusionOf(cfg).on ? vis.V * s : s,
      q: new Map(),
    });
  }

  // Shared measurement-path machinery — exact twin of the scoreValue block.
  const useLooks = cfg.aggregation.unit === 'looks' && cfg.aggregation.matchBonus;
  const paths = new PathCacheExact(figure, frame, page, cfg);
  const looksWCache = new Map<string, number[]>();
  const looksWeightsFor = (cands: readonly Carrier[]): number[] => {
    const ck = cands.map((c) => c.id).join('|');
    let ws = looksWCache.get(ck);
    if (ws === undefined) {
      ws = cands.map((a, i) => {
        let s: number | null = null;
        for (let j = 0; j < cands.length; j++) {
          if (j === i) continue;
          const ov = paths.overlap(a, cands[j]!);
          if (ov !== null) s = s === null ? ov : s + ov;
        }
        return s === null ? 1 : 1 / (1 + s);
      });
      looksWCache.set(ck, ws);
    }
    return ws;
  };

  const relations: RelationBreakdown[] = [];
  let reward = 0;
  for (const { rel, cands } of perRel) {
    const maxRung = maxRewardFor(rel.type, cfg) || 1;
    const rows: CarrierScore[] = [];
    const qs: number[] = [];
    const looksWN = useLooks ? looksWeightsFor(cands) : undefined;
    let noneCarries = 1; // the baseline's Πₘ(1 − passₘ), config.strict
    for (let ci = 0; ci < cands.length; ci++) {
      const car = cands[ci]!;
      const cell = cells.get(car.id)!;
      const re = rewardExact(cell.c, rel.datavec, rel.type, cfg, car.unitClass, cell.w, car.measurement.angleKind);
      let passes = cell.salience;
      for (const g of re.rungs) passes *= passMark(g.f, cfg);
      noneCarries *= 1 - passes;
      const q = cell.salience * (re.total / maxRung);
      cell.q.set(rel.key, q);
      qs.push(q);
      const row: CarrierScore = {
        id: car.id,
        label: car.label,
        stamp: car.stamp,
        aliases: car.aliases,
        salience: cell.salience,
        q,
        signedTau: 2 * fOrdExact(cell.c, rel.datavec, cell.w) - 1,
        rungs: re.rungs,
      };
      if (looksWN !== undefined) row.lookWeight = looksWN[ci]!;
      rows.push(row);
    }
    rows.sort((a, b) => b.q - a.q);
    const aggregated = aggregateExact(qs, cfg, looksWN);
    const relEntry: RelationBreakdown = {
      key: rel.key,
      dataType: rel.type,
      aggregated,
      carried: cands.length ? 1 - noneCarries : 0,
      carriers: rows,
    };
    if (looksWN !== undefined) {
      let s = 0;
      for (const c of looksWN) s += c;
      relEntry.effectiveLooks = s;
    }
    relations.push(relEntry);
    reward += aggregated;
  }
  let baseline = 0;
  for (const r of relations) baseline += r.carried ?? 0;

  // BONUSES — exact twin of the scoreValue loop; each writes its own breakdown fields.
  const bonuses = emptyBonusBreakdown();
  const bonusCtx: BonusContextExact = { cfg, perRel, cells, paths };
  const bonusTotals: number[] = [];
  for (const b of BONUSES) {
    const w = b.weight(cfg);
    if (w !== 0) bonusTotals.push(b.exact(bonusCtx, w, bonuses));
  }

  const cellQ: CellQExact[] = [...cells.values()].map((s) => ({
    id: s.carrier.id,
    carrier: s.carrier,
    line: onCircle(s.carrier, cfg) ? unwrapAtGapN(s.c) : s.c,
    floor: spreadFloorFor(s.carrier.unitClass, cfg, s.carrier.measurement.angleKind),
    salience: s.salience,
    derived: s.carrier.derived,
    q: s.q,
  }));
  const ctx: PenaltyContext = {
    map: referenceMap(cfg),
    registry: REGISTRY,
    frame,
    page,
    data,
    cfg,
    cellsExact: cellQ,
  };
  const pen = totalPenaltyExact(figure, ctx);
  const maxReward = relations.length;
  // Same float association as scoreValue: ((reward − penalty) + b₁) + b₂ …, absent bonuses skipped.
  let total = reward - pen.total;
  for (const t of bonusTotals) total += t;
  return {
    total,
    reward,
    baseline,
    penalty: pen.total,
    maxReward,
    quality: maxReward > 0 ? reward / maxReward : 0,
    relations,
    penalties: pen.terms,
    bonuses,
    distinctCarriers: all.length,
    censusSize: REGISTRY.size,
    itemVisibility: vis,
  };
}

// ── single-assignment helpers (for the 'fixed'/'best' assignment policies — CONCEPT §7 invention) ──

/** Reward-only, exact, for a fixed figure and a SINGLE-carrier map (the argmax objective).
 *  v2: each relation's single cell is scored with the same salience-gated, rung-normalized q. */
export function rewardOf(
  figure: Figure,
  data: DataSet,
  map: AssignmentMap,
  cfg: Config = config,
  frame: PositedFrame = frameFromConfig(cfg),
  page: Page = pageFromConfig(cfg),
): number {
  const all = carriers(cfg);
  let total = 0;
  const V = occlusionOf(cfg).on ? itemVisibilityExact(figure, cfg).V : 1;
  for (const rel of dataRelations(data)) {
    const id = map.get(rel.key);
    if (id === undefined) continue;
    const car = carrierFor(id, all);
    const c = car.measurement.extract(figure, frame, page);
    const maxRung = maxRewardFor(rel.type, cfg) || 1;
    const re = rewardExact(c, rel.datavec, rel.type, cfg, car.unitClass, undefined, car.measurement.angleKind);
    total += V * salienceExact(c, thetaFor(car.unitClass, cfg, car.measurement.angleKind), undefined, onCircle(car, cfg), sharpnessOf(cfg)) * (re.total / maxRung);
  }
  return total;
}

/** Resolve a single-carrier assignment under a policy (used by the 'fixed'/'best' modes). */
export function resolveAssignment(
  policy: AssignmentPolicy,
  data: DataSet,
  figure: Figure,
  cfg: Config = config,
  frame: PositedFrame = frameFromConfig(cfg),
  page: Page = pageFromConfig(cfg),
): AssignmentMap {
  const scoreOf = (map: AssignmentMap): number => rewardOf(figure, data, map, cfg, frame, page);
  const ctx = makeContext(data, figure, scoreOf, cfg, frame, page);
  return policy.choose(ctx);
}
