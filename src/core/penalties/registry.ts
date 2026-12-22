// src/core/penalties/registry.ts
//
// The penalty registry (CONCEPT.md §8). Total score is S = reward − Σ penalties. Penalties are
// first-class, registered terms with configurable weights defaulting to 0 — sewn in at the deepest
// level (Principle I) even while switched off. score.ts sums this registry unchanged.

import type { Value } from '../autograd/engine';
import { val, add, mul } from '../autograd/engine';
import type { Config } from '../../config';
import type { Figure } from '../figure';
import type { Page, PositedFrame } from '../frame';
import type { DataSet } from '../data';
import type { AssignmentMap } from '../assignment';
import type { Measurement } from '../measurements/types';
import type { Carrier } from '../measurements/registry';
import { spuriousness } from './spuriousness';
import { frozenDof } from './frozenDof';
import { economy } from './economy';
import { offPageInk } from './offPageInk';

export type PenaltyName = 'spuriousness' | 'frozenDof' | 'economy' | 'offPageInk';

/** One scored cell as computed by score.ts (differentiable path): the carrier's salience and its
 *  per-relation q values. The data-ink penalty CONSUMES these — score.ts computes each cell exactly
 *  once per eval and passes them down; the penalty layer never re-extracts or re-scores (v2). */
export interface CellQValue {
  readonly id: string;
  readonly carrier: Carrier;
  /** The reading's 12-vector read on a line (an angle from its widest gap, as its salience reads it). */
  readonly line: Value[];
  /** The reading's legibility spread floor (its unit class's; keeps a flat reading's Weber fraction finite). */
  readonly floor: number;
  readonly salience: Value;
  /** A derived reading (Carrier.derived): exempt from the data-ink charge under dataInk.derived = 'exempt'. */
  readonly derived: boolean;
  /** relation key → q ∈ [0,1] (salience-gated, rung-normalized cell). */
  readonly q: ReadonlyMap<string, Value>;
}

/** Exact twin of CellQValue (display path). */
export interface CellQExact {
  readonly id: string;
  readonly carrier: Carrier;
  readonly line: ArrayLike<number>;
  readonly floor: number;
  readonly salience: number;
  readonly derived: boolean;
  readonly q: ReadonlyMap<string, number>;
}

export interface PenaltyContext {
  readonly map: AssignmentMap;
  readonly registry: ReadonlyMap<string, Measurement>;
  readonly frame: PositedFrame;
  readonly page: Page;
  readonly data: DataSet;
  readonly cfg: Config;
  /** The scored cells (differentiable path). Present when called from scoreValue. */
  readonly cells?: readonly CellQValue[];
  /** The scored cells (exact path). Present when called from scoreExact. */
  readonly cellsExact?: readonly CellQExact[];
}

export interface Penalty {
  readonly name: PenaltyName;
  weight(cfg: Config): number;
  /** Differentiable penalty value ≥ 0 (over the Value leaves). */
  value(leaves: Value[], ctx: PenaltyContext): Value;
  /** Exact display value. */
  valueExact(figure: Figure, ctx: PenaltyContext): number;
  /** Optional: the exact value split over its PARTS (e.g. the data-ink penalty's per-reading ink),
   *  for explaining a score. The parts' SUM is exactly valueExact (pinned by tests). */
  partsExact?(figure: Figure, ctx: PenaltyContext): PenaltyPart[];
}

/** One part of a penalty's exact value (a reading, for the data-ink penalty). */
export interface PenaltyPart {
  /** The carrier (reading) id. */
  readonly id: string;
  /** Its share of the penalty's value (≥ 0): the value is the sum of the parts. */
  readonly value: number;
}

/** The registered penalties. Order is display order. */
export const PENALTIES: readonly Penalty[] = [spuriousness, frozenDof, economy, offPageInk];

export interface PenaltyTermValue {
  name: PenaltyName;
  value: Value; // raw term value
  weight: number;
  weighted: Value; // weight · value
}

export function totalPenaltyValue(
  leaves: Value[],
  ctx: PenaltyContext,
): { total: Value; terms: PenaltyTermValue[] } {
  let total: Value = val(0);
  const terms: PenaltyTermValue[] = [];
  for (const p of PENALTIES) {
    const value = p.value(leaves, ctx);
    const weight = p.weight(ctx.cfg);
    const weighted = mul(val(weight), value);
    total = add(total, weighted);
    terms.push({ name: p.name, value, weight, weighted });
  }
  return { total, terms };
}

export interface PenaltyTermExact {
  name: PenaltyName;
  value: number;
  weight: number;
  weighted: number;
  /** The value split over its parts, for penalties that define them (Penalty.partsExact). */
  parts?: PenaltyPart[];
}

export function totalPenaltyExact(
  figure: Figure,
  ctx: PenaltyContext,
): { total: number; terms: PenaltyTermExact[] } {
  let total = 0;
  const terms: PenaltyTermExact[] = [];
  for (const p of PENALTIES) {
    const value = p.valueExact(figure, ctx);
    const weight = p.weight(ctx.cfg);
    const weighted = weight * value;
    total += weighted;
    const parts = p.partsExact?.(figure, ctx);
    terms.push(parts ? { name: p.name, value, weight, weighted, parts } : { name: p.name, value, weight, weighted });
  }
  return { total, terms };
}
