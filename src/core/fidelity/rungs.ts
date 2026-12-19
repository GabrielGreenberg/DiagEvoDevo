// src/core/fidelity/rungs.ts
//
// The registered rungs, their weights, and the height-cap by DATA scale type (CONCEPT.md §6).
// "Ladder height is set by the DATA, never the figure": the rungs scored for a data relation are
// exactly those whose own scale type ≤ the data relation's scale type.
//   • sales → ratio data  → 3 rungs (ordinal ⊂ interval ⊂ ratio), max w_ord + w_int + w_ratio
//   • order → ordinal data → 1 rung (ordinal), max w_ord
// The figure may over-provide structure harmlessly; the data can never grant a rung it lacks.
//
// v2: every rung form receives the CARRIER'S UNIT CLASS ('length' | 'angle') so unit-bearing
// parameters (the ordinal legibility spread floor) are read from the right config knob — page
// units for positions/lengths, radians for bearings.
//
// v2.2 (ratio≤cyclic restore): the unit class also selects the rung FORM — the same routing
// pattern, one level up. Angle carriers score {tauSym (raw, documented localized-cut limitation),
// fIntCirc (Mardia circular–linear R², wrap/rotation-invariant), fRatio (unchanged: circular-
// appropriate as-is — see RATIO_RUNG)}; length carriers are untouched.

import { Value, val, add, mul, sub, sigmoid } from '../autograd/engine';
import { ScaleType, scaleLeq } from '../scale';
import { config as DEFAULTS, type Config } from '../../config';
import type { AngleKind, UnitClass } from '../measurements/types';
import {
  tauSym,
  fInt,
  fIntCirc,
  fRatio,
  tauSymExact,
  fIntExact,
  fIntCircExact,
  fRatioExact,
} from './ladder';

export type RungName = 'ord' | 'int' | 'ratio';

/** The legibility spread floor for a carrier's unit class (CONCEPT §6 v2). Sorted census: AXIAL
 *  angle carriers (tilt = doubled angle) route to the 2× floor — a physical tilt spread δ reads
 *  as 2δ in θ_ax, so the doubled scale keeps the same physical meaning. */
export function spreadFloorFor(unit: UnitClass, cfg: Config, angleKind?: AngleKind): number {
  if (unit !== 'angle') return cfg.legibility.spreadFloorLen;
  return angleKind === 'axial' ? cfg.legibility.spreadFloorAngleAxial : cfg.legibility.spreadFloorAngle;
}

/** The salience resolution θ for a carrier's unit class (CONCEPT §6 v2 reader model). Sorted
 *  census: AXIAL angle carriers route to the doubled θ (see spreadFloorFor). */
export function thetaFor(unit: UnitClass, cfg: Config, angleKind?: AngleKind): number {
  if (unit !== 'angle') return cfg.salience.thetaLen;
  return angleKind === 'axial' ? cfg.salience.thetaAngleAxial : cfg.salience.thetaAngle;
}

export interface Rung {
  readonly name: RungName;
  /** The rung's own scale type (used for the height-cap comparison). */
  readonly scaleType: ScaleType;
  weight(cfg: Config): number;
  /** `w`: per-item visibility weights (W3.2 radius gate) — supplied for ANGLE carriers only; a
   *  bearing whose anchor vector is shorter than θ_bearing smoothly carries no weight, which is
   *  what closes the atan2 discontinuity at the frame origin (undefined bearings never matter).
   *  `angleKind`: routes the angular reader-resolution scales for axial vs bearing carriers. */
  fDiff(c: Value[], v: Value[], cfg: Config, unit: UnitClass, w?: Value[], angleKind?: AngleKind): Value;
  fExact(
    c: ArrayLike<number>,
    v: ArrayLike<number>,
    cfg: Config,
    unit: UnitClass,
    w?: ArrayLike<number>,
    angleKind?: AngleKind,
  ): number;
}

export const ORD_RUNG: Rung = {
  name: 'ord',
  scaleType: ScaleType.Ordinal,
  weight: (cfg) => cfg.weights.w_ord,
  // v2: the rung fidelity is τ_sym (chance-corrected, direction-symmetric), floored at the
  // carrier-unit legibility scale. v2.2: on angle carriers this stays the RAW form over atan2
  // values — order across the ±π cut misreads locally (documented limitation). 2026-12-13: NOT
  // read from the widest gap (fidelity/circular.ts) — where a fan's order starts is the reader's
  // convention, and a gap-chosen start reorders spokes and dials (measured: jittered spokes then
  // score above their idealized system). A straddling but still carrier is silenced upstream by
  // its salience, which IS read on the circle.
  fDiff: (c, v, cfg, unit, w, angleKind) =>
    tauSym(c, v, cfg.T, spreadFloorFor(unit, cfg, angleKind), cfg.eps.absSmooth, cfg.eps.corrVar, w),
  fExact: (c, v, _cfg, _unit, w) => tauSymExact(c, v, w),
};

export const INT_RUNG: Rung = {
  name: 'int',
  scaleType: ScaleType.Interval,
  weight: (cfg) => cfg.weights.w_int,
  // v2.2: the FORM routes by unit class (the spreadFloorFor pattern, one level up). Angle carriers
  // use the Mardia circular–linear R² — wrap-invariant (no ±π cliff) and rotation-invariant (a
  // dial's zero is arbitrary: exactly the interval rung's "decodable up to an affine anchor").
  // Length carriers keep plain r². Both share eps.corrVar (constant carrier ⇒ 0, never NaN).
  fDiff: (c, v, cfg, unit, w) =>
    unit === 'angle' ? fIntCirc(c, v, cfg.eps.corrVar, w) : fInt(c, v, cfg.eps.corrVar),
  // the circular exact twin takes the SAME ε as the Value path (rank-1 cancellation guard —
  // see fIntCircExact's doc block); the linear r² needs none (Cauchy–Schwarz bounds it in floats).
  fExact: (c, v, cfg, unit, w) =>
    unit === 'angle' ? fIntCircExact(c, v, cfg.eps.corrVar, w) : fIntExact(c, v),
};

export const RATIO_RUNG: Rung = {
  name: 'ratio',
  scaleType: ScaleType.Ratio,
  weight: (cfg) => cfg.weights.w_ratio,
  // v2.1 signed-safe form: magnitude ∝ value AND coherent sign, per-entry v-implied normalization
  // (F_ratio = 1 exactly at c = ±k·v; no positivity clamp).
  // v2.2: the SAME form serves angle carriers unchanged — it is circular-appropriate as-is. The
  // magnitude |θ| = √(θ²+ε) is CONTINUOUS across the ±π atan2 cut (π−δ and −π+δ have the same
  // magnitude), so a gauge reads |bearing| ∝ value with a coherent side (mirrored dials legible,
  // like mirrored bars). The side-coherence factor has one real, physically meaningful, LOCALIZED
  // discontinuity: an item crossing |θ| = π flips its side, moving coh by ≈ that item's share
  // (≤ (2/n)/tanh(1/2κ) ≈ 0.17 at n=12) — bounded and measured in the dial tests, vs v1's
  // catastrophic whole-relation cliff (5.56 → 0.84 from a 0.002 rad rotation).
  fDiff: (c, v, cfg, _unit, w) =>
    fRatio(c, v, cfg.sigma0Sq, cfg.ratioSign.kappa, cfg.eps.length, cfg.eps.sigDenom, cfg.eps.absSmooth, w),
  fExact: (c, v, cfg, _unit, w) =>
    fRatioExact(c, v, cfg.sigma0Sq, cfg.ratioSign.kappa, cfg.eps.length, cfg.eps.sigDenom, w),
};

/** The registry, in ascending strictness. */
export const RUNGS: readonly Rung[] = [ORD_RUNG, INT_RUNG, RATIO_RUNG];

/** The rungs scored for a data relation of the given scale type (height-cap by the DATA). */
export function rungsForData(dataType: ScaleType): Rung[] {
  return RUNGS.filter((r) => scaleLeq(r.scaleType, dataType));
}

/** The maximum attainable reward for a relation of the given data type (all its rungs perfect).
 *  v2.2: UNCHANGED by the unit-class routing — a perfect dial earns the full ladder, same as a
 *  perfect bar (angles are not second-class carriers; that is the point of the restore). M10 may
 *  recalibrate per-unit-class weights later if perceptual-decoding evidence warrants it. */
export function maxRewardFor(dataType: ScaleType, cfg: Config): number {
  return rungsForData(dataType).reduce((s, r) => s + r.weight(cfg), 0);
}

// ── rung credit: graded (EVOLVER score) or pass/fail (SYSTEM score; config.strict) ──────────────

/** The pass mark of one rung's fidelity: σ(k·(f − pass)) (config.strict). Defined whether or not
 *  the System score is on — the baseline ("carried at least once") always uses it. */
export function passMark(f: number, cfg: Config): number {
  const s = cfg.strict ?? DEFAULTS.strict; // snapshots older than the knob: the default step
  return 1 / (1 + Math.exp(-s.sharpness * (f - s.pass)));
}

/** What a rung's fidelity earns (exact): f itself under the Evolver score; its pass mark under the
 *  System score. Snapshots older than config.strict read as the Evolver score. */
export function rungCredit(f: number, cfg: Config): number {
  return cfg.strict?.on ? passMark(f, cfg) : f;
}

/** Differentiable twin of rungCredit. Under the Evolver score it returns f itself (same node:
 *  the graded tape is unchanged). */
export function rungCreditValue(f: Value, cfg: Config): Value {
  if (!cfg.strict?.on) return f;
  return sigmoid(mul(val(cfg.strict.sharpness), sub(f, val(cfg.strict.pass))));
}

export interface RungValue {
  name: RungName;
  f: Value; // the differentiable fidelity ∈ [0,1]
}

export interface RewardValue {
  total: Value; // Σ w_rung · F_rung
  rungs: RungValue[];
}

/**
 * Differentiable reward for one assigned relation: the carrier's 12-vector c (Value[]) against the
 * data vector v (Value[] of constants), height-capped by dataType, unit-parameterized by the
 * carrier's unit class.
 */
export function rewardValue(
  c: Value[],
  v: Value[],
  dataType: ScaleType,
  cfg: Config,
  unit: UnitClass,
  w?: Value[],
  angleKind?: AngleKind,
): RewardValue {
  const rs = rungsForData(dataType);
  let total: Value = val(0);
  const rungs: RungValue[] = [];
  for (const r of rs) {
    const f = r.fDiff(c, v, cfg, unit, w, angleKind);
    total = add(total, mul(val(r.weight(cfg)), rungCreditValue(f, cfg)));
    rungs.push({ name: r.name, f });
  }
  return { total, rungs };
}

export interface RungExact {
  name: RungName;
  f: number;
}

export interface RewardExact {
  total: number;
  rungs: RungExact[];
}

/** Exact reward (display path): same composition, exact per-rung fidelities. */
export function rewardExact(
  c: ArrayLike<number>,
  v: ArrayLike<number>,
  dataType: ScaleType,
  cfg: Config,
  unit: UnitClass,
  w?: ArrayLike<number>,
  angleKind?: AngleKind,
): RewardExact {
  const rs = rungsForData(dataType);
  let total = 0;
  const rungs: RungExact[] = [];
  for (const r of rs) {
    const f = r.fExact(c, v, cfg, unit, w, angleKind);
    total += r.weight(cfg) * rungCredit(f, cfg);
    rungs.push({ name: r.name, f });
  }
  return { total, rungs };
}
