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
/** SORTED CENSUS (CONCEPT §3, 2026-07-16): the stored start/end labels are a production
 *  convention the reader cannot see, so no measurement may consult them. `lo`/`hi` are
 *  POST-PROJECTION per-reading selectors: the reading is computed for BOTH stored endpoints
 *  identically, then smoothly sorted (smin/smax). They are NOT points — different readings of
 *  `lo` may select different physical endpoints, by design. */
export type Part = 'lo' | 'hi' | 'midpoint' | 'displacement' | 'loPar' | 'hiPar' | 'loPerp' | 'hiPerp';
/** CROSS-SELECTED ENDPOINTS (2026-12-17, Gabriel: a slope graph needs "the height of the left
 *  end"): `loPar`/`hiPar` select the endpoint with the lower/higher ∥ projection (the left/right
 *  end) and `loPerp`/`hiPerp` the one with the lower/higher ⊥ projection (the lower/upper end) —
 *  then read the OTHER projection of that same endpoint: left-end y, right-end y, lower-end x,
 *  upper-end x. Unlike lo/hi these ARE points (one endpoint, two channels): the selection is the
 *  soft blend P_sel = (P₁+P₂)/2 + (P₁−P₂)·h of paths.ts, still blind to the stored order. */
export type CrossPart = 'loPar' | 'hiPar' | 'loPerp' | 'hiPerp';
export const CROSS_PARTS: readonly CrossPart[] = ['loPar', 'hiPar', 'loPerp', 'hiPerp'];
export const isCrossPart = (p: Part): p is CrossPart => (CROSS_PARTS as readonly Part[]).includes(p);
/** The channel a cross part SELECTS its endpoint by (∥ for left/right, ⊥ for lower/upper). */
export const selectChannelOf = (p: CrossPart): 'projPar' | 'projPerp' => (p === 'loPar' || p === 'hiPar' ? 'projPar' : 'projPerp');
/** Which end of that channel it selects. */
export const sideOf = (p: CrossPart): 'lo' | 'hi' => (p === 'loPar' || p === 'loPerp' ? 'lo' : 'hi');
/** The one live reading of a cross part: the projection it does NOT select by. */
export const crossReadingOf = (p: CrossPart): 'projPar' | 'projPerp' => (selectChannelOf(p) === 'projPar' ? 'projPerp' : 'projPar');
export type Reading = 'projPar' | 'projPerp' | 'magnitude' | 'angle';

/** The unit class of a reading: lengths/positions live in page units, bearings in radians.
 *  Drives the unit-appropriate salience θ and legibility spread floor (CONCEPT §6 v2). */
export type UnitClass = 'length' | 'angle';

/** The KIND of an angle reading (sorted census): a 'bearing' is a plain direction in radians
 *  (fr·mid angle); 'axial' is a doubled-angle axis reading, θ_ax = atan2(2·Δx·Δy, Δx²−Δy²)
 *  (tilt — invariant under endpoint exchange). The two are INCOMMENSURABLE as numbers (axial
 *  half-turn radians vs bearing radians): eq-pairs require equal angleKind, and the reader-
 *  resolution scales route by it (θ_angle vs θ_angleAxial — angle doubling maps a physical
 *  tilt difference δ to 2δ in θ_ax). */
export type AngleKind = 'bearing' | 'axial';

export const ANCHORS: readonly Anchor[] = ['page', 'frame'];
export const PARTS: readonly Part[] = ['lo', 'hi', 'midpoint', 'displacement', ...CROSS_PARTS];
export const READINGS: readonly Reading[] = ['projPar', 'projPerp', 'magnitude', 'angle'];

export interface Measurement {
  /** e.g. 'frame.lo.projPar'. */
  readonly id: string;
  /** Plain-English name for the UI (v2 user request): 'left x', '|run|', 'length', 'fr·near dist' … */
  readonly label: string;
  readonly anchor: Anchor;
  readonly part: Part;
  readonly reading: Reading;
  readonly stamp: ScaleType;
  /** 'length' (page units) or 'angle' (radians). */
  readonly unitClass: UnitClass;
  /** ANGLE readings only (undefined otherwise): 'axial' for the doubled-angle tilt,
   *  'bearing' for point bearings. Routes eq-pairing and the angular reader-resolution scales. */
  readonly angleKind: AngleKind | undefined;
  /** DERIVED readings (2026-12-18): a reading that is a FUNCTION of other census readings, so it
   *  can show no variation they do not already show. The cross-selected ends are derived: once a
   *  segment's left x, right x, lower y, upper y and its tilt's sense (/ or \\) are fixed, so are
   *  left-end y, right-end y, lower-end x and upper-end x. A derived reading may CARRY a relation
   *  like any other, but the data-ink penalty does not charge it (config dataInk.derived): its
   *  variation is charged once, through the readings it is made of — otherwise a slope graph's
   *  tiny tilt flips (/ ↔ \\) read as full rail-width jumps in lower-end x. */
  readonly derived: boolean;
  /** Plain-number path (display / exact metrics): the length-12 reading vector. */
  /** `epsSort` overrides the reader's tie width (config.census.epsSort) — 0 reads the ink exactly
   *  (true min/max/|·|); the system solver draws that way. Omitted: the reader's own readings. */
  extract(figure: Figure, frame?: PositedFrame, page?: Page, epsSort?: number): Float64Array;
  /** Differentiable path: same formula over the 48 Value leaves → length-12 Value vector. */
  extractValue(leaves: Value[], frame?: PositedFrame, page?: Page): Value[];
  /** W3.2 radius gate — ANGLE readings only (undefined otherwise): per-item visibility weight
   *  ρ²/(ρ²+θ_b²) of the SAME part vector the bearing reads. A bearing without visible radial
   *  extent smoothly carries no weight (closes the atan2 origin discontinuity). */
  readonly visWeights: ((figure: Figure, thetaB: number, frame?: PositedFrame) => Float64Array) | undefined;
  /** Differentiable twin of visWeights. */
  readonly visWeightsValue: ((leaves: Value[], thetaB: number, frame?: PositedFrame) => Value[]) | undefined;
}
