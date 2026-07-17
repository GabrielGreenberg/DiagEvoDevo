// src/core/measurements/types.ts
//
// A Measurement is one cell of the stock (CONCEPT.md §3): a fixed (anchor, part, reading) choice
// with its scale-type stamp, plus the two extraction paths.
//
// The 12-vector is the atomic unit of comparison (CONCEPT §4): each measurement, applied across the
// twelve lines, yields one length-12 vector. A measurement fixes exactly ONE reading, so a
// cross-reading vector ("A's length vs B's angle") is unrepresentable through this API — that is
// commensurability §5 enforced structurally, not by a runtime check.

import type { Value } from '../autograd/engine';
import type { Figure } from '../figure';
import type { Page, PositedFrame } from '../frame';
import type { ScaleType } from '../scale';

export type Anchor = 'page' | 'frame';
export type Part = 'start' | 'end' | 'midpoint' | 'displacement';
export type Reading = 'projPar' | 'projPerp' | 'magnitude' | 'angle';

/** The unit class of a reading: lengths/positions live in page units, bearings in radians.
 *  Drives the unit-appropriate salience θ and legibility spread floor (CONCEPT §6 v2). */
export type UnitClass = 'length' | 'angle';

export const ANCHORS: readonly Anchor[] = ['page', 'frame'];
export const PARTS: readonly Part[] = ['start', 'end', 'midpoint', 'displacement'];
export const READINGS: readonly Reading[] = ['projPar', 'projPerp', 'magnitude', 'angle'];

export interface Measurement {
  /** e.g. 'frame.end.projPar'. */
  readonly id: string;
  /** Plain-English name for the UI (v2 user request): 'start x', 'run', 'length', 'fr·start dist' … */
  readonly label: string;
  readonly anchor: Anchor;
  readonly part: Part;
  readonly reading: Reading;
  readonly stamp: ScaleType;
  /** 'length' (page units) or 'angle' (radians). */
  readonly unitClass: UnitClass;
  /** Plain-number path (display / exact metrics): the length-12 reading vector. */
  extract(figure: Figure, frame?: PositedFrame, page?: Page): Float64Array;
  /** Differentiable path: same formula over the 48 Value leaves → length-12 Value vector. */
  extractValue(leaves: Value[], frame?: PositedFrame, page?: Page): Value[];
  /** W3.2 radius gate — ANGLE readings only (undefined otherwise): per-item visibility weight
   *  ρ²/(ρ²+θ_b²) of the SAME part vector the bearing reads. A bearing without visible radial
   *  extent smoothly carries no weight (closes the atan2 origin discontinuity). */
  readonly visWeights: ((figure: Figure, thetaB: number, frame?: PositedFrame) => Float64Array) | undefined;
  /** Differentiable twin of visWeights. */
  readonly visWeightsValue: ((leaves: Value[], thetaB: number, frame?: PositedFrame) => Value[]) | undefined;
}
