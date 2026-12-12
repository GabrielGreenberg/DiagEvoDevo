// src/core/systems/system.ts
//
// REPRESENTATIONAL SYSTEMS (design doc §"Representational systems", user framing 2026-12-04): the
// TYPE a figure is a token of. A system is three lists over the distinct readings (carriers):
//
//   correspondences — data relation ↔ reading, at a strength (the highest ladder rung it passes),
//                     with a direction (same way round as the data, or reversed);
//   constants       — readings that must NOT vary (a bar chart is defined as much by its fixed
//                     baseline and tilt as by what varies);
//   identities      — groups of readings that return the same numbers (tip height ≡ length). These
//                     mostly FOLLOW from the first two; they are recorded because they are what the
//                     agreement bonus pays for and what makes a system compact to state.
//
// A system can be DRAWN for any dataset (`realize`), which is what lets the census score it across
// many datasets: "bars are best" becomes a claim about systems, not about one figure on one seed.
// Built-in systems realize through their exact figure recipe; extracted systems (from evolved
// figures) will realize through the general solver (design doc build step 4).

import type { Config } from '../../config';
import type { DataSet } from '../data';
import type { Figure } from '../figure';
import type { RungName } from '../fidelity/rungs';

export type RelationKey = 'sales' | 'order';

/** The fitted SCALE of a correspondence (Gabriel's "relation ↔ reading, strength, scale").
 *  • ratio / interval: on the data it was fitted on, reading ≈ intercept + slope·g (g = the values,
 *    or the label positions for order), with [lo, hi] g's extent there. Redrawing for new data keeps
 *    the READING's extent: a ratio scale keeps the reading at the largest value (through zero), an
 *    interval scale keeps the readings at both ends.
 *  • ordinal: only order is claimed, so the scale is the template's reading LEVELS, sorted the way
 *    the correspondence runs; redrawing hands the k-th smallest item the k-th level. (Anything
 *    stronger, e.g. "evenly spaced by rank", would impose structure the system does not claim.) */
export interface ReadingScale {
  slope: number;
  intercept: number;
  lo: number;
  hi: number;
  /** Ordinal only: the template's reading values in data order (smallest item first). */
  levels?: number[];
}

export interface Correspondence {
  relation: RelationKey;
  /** Canonical carrier ids that return the SAME numbers and all carry this relation (an identity
   *  group, best first). The first is the representative. */
  readings: string[];
  /** The strongest rung passed (ordinal ⊂ interval ⊂ ratio), capped by the data's scale type. */
  strength: RungName;
  /** +1 = same way round as the data; −1 = reversed (still readable: τ_sym is direction-free). */
  direction: 1 | -1;
  /** The cell quality q ∈ [0,1] of the representative on the source figure (how cleanly it holds). */
  quality: number;
  /** The representative's fitted scale on the source figure. */
  scale: ReadingScale;
  /** Ordinal only: draw the readings AT the scale's levels, not merely in order. A system's
   *  CANONICAL drawing sets this (label order at evenly spaced positions, enumerate.ts), so the
   *  drawing is fixed by the system, not inherited from whatever figure it started from. The claim
   *  stays ordinal; only the drawing is pinned. */
  exact?: boolean;
}

export interface ConstantReading {
  /** Canonical carrier ids held at the same constant value (an identity group). */
  readings: string[];
  /** The shared value (page units, or radians for angles). Absent = "held still at whatever
   *  level": the readings must not vary, but their common level is free (enumerated systems). */
  value?: number;
}

export type SystemSource =
  | { kind: 'builtin'; recipe: string }
  | { kind: 'extracted'; figure: number[]; dataSeed: number; note?: string };

export interface RepSystem {
  id: string;
  name: string;
  note: string;
  source: SystemSource;
  correspondences: Correspondence[];
  constants: ConstantReading[];
  /** Readings that vary visibly but carry nothing and are NOT forced by the system (what
   *  idealization freezes). */
  free: string[];
  /** Readings that vary only because the system makes them (a bar's midpoint height follows its
   *  length): consequences, not free variation. */
  entailed: string[];
  /** Draw the system for a dataset. */
  realize(data: DataSet, cfg: Config): Figure;
}
