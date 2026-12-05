// src/core/bonuses/registry.ts
//
// The BONUS registry (2026-12-04 refactor) — the mirror of penalties/registry.ts. Total score is
//   S = reward − Σ penalties + Σ bonuses,
// where each bonus is a first-class registered term with its weight in config. Before this module
// the two bonuses (coincidence, inked fraction) were inline blocks written twice in score.ts.
// Each bonus now owns BOTH twins (differentiable `value`, exact `exact`) in its own file, next to
// each other, exactly like a penalty.
//
// WEIGHT-0 SKIP (the house convention for bonuses, unlike penalties): a bonus whose weight is 0 is
// not called at all — zero tape nodes, absent from the total's float expression, absent display
// fields. score.ts enforces this; a bonus implementation may assume weight ≠ 0.
//
// BIT-EXACTNESS: score.ts evaluates BONUSES in registry order, after the reward and before the
// penalties, and folds the weighted terms into the total in the same order:
//   total = (((reward − penalty) + b₁) + b₂) …   (absent terms skipped)
// which is precisely the historical expression — pinned by lookAggregation.test.ts §6.1 and the
// coincidence / inkedFraction suites.

import type { Value } from '../autograd/engine';
import type { Config } from '../../config';
import type { DataRelation } from '../assignment';
import type { Carrier } from '../measurements/registry';
import type { PathCacheValue, PathCacheExact } from '../pathCache';
import { coincidence } from './coincidence';
import { inkedFraction } from './inkedFraction';

/** A scored cell as score.ts computed it (differentiable path): the carrier's extracted vector,
 *  its visibility weights, and its per-relation q. Bonuses read cells, never recompute them. */
export interface BonusCellValue {
  readonly carrier: Carrier;
  readonly c: Value[];
  readonly w: Value[] | undefined;
  readonly q: ReadonlyMap<string, Value>;
}

/** Exact twin of BonusCellValue. */
export interface BonusCellExact {
  readonly carrier: Carrier;
  readonly c: Float64Array;
  readonly w: Float64Array | undefined;
  readonly q: ReadonlyMap<string, number>;
}

export interface RelationCandidates {
  readonly rel: DataRelation;
  readonly cands: readonly Carrier[];
}

export interface BonusContextValue {
  readonly cfg: Config;
  readonly perRel: readonly RelationCandidates[];
  readonly cells: ReadonlyMap<string, BonusCellValue>;
  /** The per-eval shared measurement-path machinery (lazy; one overlap per unordered pair). */
  readonly paths: PathCacheValue;
}

export interface BonusContextExact {
  readonly cfg: Config;
  readonly perRel: readonly RelationCandidates[];
  readonly cells: ReadonlyMap<string, BonusCellExact>;
  readonly paths: PathCacheExact;
}

/** One coincident carrier pair in a relation's coincidence breakdown. */
export interface CoincidencePair {
  key: string; // relation key
  a: string; // canonical carrier id
  b: string;
  aLabel: string;
  bLabel: string;
  eq: number; // equality kernel ∈ [0,1] (1 = same number in the same page units, per item)
  contribution: number; // pairScore — this pair's entry in the relation's pair-LSE
  /** STRONG mode only: the ink-path factor strongOverlap = mean_i(ov_i·g_i) ∈ [0,1] that entered
   *  contribution. Absent in weak mode and on no-linear-path (angle-class) pairs, whose strong
   *  contribution is the weak formula (measurements/paths.ts header). */
  overlap?: number;
}

/** The inked-fraction (self-demonstration) bonus breakdown (config.bonuses.inkedFraction). */
export interface InkedFractionBreakdown {
  /** weight · Σ_R relInk — the term that enters `total`. */
  total: number;
  /** Per-relation LSE over F·q^gateP contributions ∈ [0,1] (unweighted). */
  relations: { relation: string; value: number }[];
  /** Top carriers — ≤ 4 per relation, contribution > 0.01 only (the coincidence display-
   *  truncation precedent; the LSE above runs over EVERY path-bearing candidate). */
  carriers: { id: string; fraction: number; contribution: number }[];
}

/** The bonus breakdown (config.bonuses). Each registered bonus writes its own fields. */
export interface BonusBreakdown {
  /** weight · Σ_R relationCoin — the term that enters `total`. 0 when the weight is 0. */
  coincidence: number;
  /** Per-relation pair-LSE ∈ [0,1] (unweighted). Empty when the term is disabled. */
  relationCoin: { key: string; value: number }[];
  /** Top pairs — ≤ 4 per relation, contribution > 0.01 only (display truncation; the LSE above
   *  runs over EVERY pair) — sorted by contribution, best first. */
  pairs: CoincidencePair[];
  /** Present only when config.bonuses.inkedFraction.weight ≠ 0 — the default Breakdown shape is
   *  unchanged (bit-exact off-switch, inkedFraction.test.ts). */
  inkedFraction?: InkedFractionBreakdown;
}

export type BonusName = 'coincidence' | 'inkedFraction';

export interface Bonus {
  readonly name: BonusName;
  weight(cfg: Config): number;
  /** The WEIGHTED differentiable term (called only at weight ≠ 0). */
  value(ctx: BonusContextValue, weight: number): Value;
  /** The WEIGHTED exact term (called only at weight ≠ 0); writes its display fields into `bd`. */
  exact(ctx: BonusContextExact, weight: number, bd: BonusBreakdown): number;
}

/** The registered bonuses. Order is evaluation, float-association, and display order. */
export const BONUSES: readonly Bonus[] = [coincidence, inkedFraction];

/** The empty breakdown every scoreExact starts from (the weight-0 shape). */
export function emptyBonusBreakdown(): BonusBreakdown {
  return { coincidence: 0, relationCoin: [], pairs: [] };
}
