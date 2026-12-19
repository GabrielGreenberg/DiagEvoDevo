// src/core/measurements/registry.ts
//
// Builds the 2×8×4 = 64-cell SORTED-CENSUS measurement stock (CONCEPT §§3–5, 2026-07-16; the four
// cross-selected endpoint parts added 2026-12-17), drops the 6 dead and 2 deferred cells of the
// original 32 and the 24 cross cells that are lo/hi again or deferred, stamps the 32 live ones.
// Census (verified by test): 19 ratio / 10 interval / 3 cyclic = 32.
//
// The 6 DEAD cells are exactly page × {lo,hi,midpoint} × {magnitude,angle}: a point-class reading
// on the bare page has no origin from which to read a magnitude or bearing. A displacement is
// self-anchored, so its magnitude (= length) and angle (= axial tilt) stay defined even on the page.
// The 2 DEFERRED cells are frame × {lo,hi} × angle — an EXPLICIT census reduction, not silently
// dead: there is no linear order on the circle, so the sorted selectors have no canonical min/max
// bearing (candidate future treatment: circular mean direction + angular separation). See stampOf.
//
// v2 adds the DISTINCT-CARRIER layer, `carriers(cfg)`: under the v1 frame (∥ page, origin 0)
// 10 of the 24 cells are exact extensional duplicates — 14 distinct carriers (12 ratio + 2 cyclic).
// Scoring over the raw census would double-count them and fake "N tracking". carriers(cfg) merges
// extensionally-equal cells by STRUCTURAL rules on the configured geometry (so the dedup stays
// correct when frames move, M8+):
//   • displacement magnitude is anchor- AND direction-free  ⇒ page ≡ frame, always;
//   • displacement projections/angle — UNSIGNED/AXIAL since the sorted census (|run|, |rise|,
//     θ_ax) — depend only on the direction's AXIS ⇒ page ≡ frame iff dirs parallel in EITHER
//     sense (sabs and the doubled angle erase the anti-parallel negation — a rule CHANGE recorded
//     in CONCEPT §5; the v1 count is unaffected);
//   • point-class (lo/hi/mid) projections: the sort commutes with the origin shift
//     (smin(a−o,b−o) = smin(a,b)−o) ⇒ frame ≡ page iff frame ∥ page WITH THE SAME SENSE and the
//     origin at the page origin (a REVERSED sense sends left x ↦ −(right x): a negation-swap
//     between distinct carriers, not extensional equality).
// A merged carrier keeps the MAX stamp of its members (e.g. 'left x' read against the frame origin
// is ratio, not interval) and records the merged-away ids as aliases[]. The full 24-cell census
// stays intact for the theory and its tests.
//
// On top of the dedup sits the EXPLORATION FILTER: carriers(cfg) drops the distinct carriers listed
// in cfg.carriers.disabled (the GUI's readings toggles) AFTER merging, so a toggle removes a merged
// carrier and its aliases together; allCarriers(cfg) is the unfiltered set the toggle UI lists.

import { N_ITEMS, config, type Config } from '../../config';
import type { Value } from '../autograd/engine';
import { add as addV, mul as mulV, div as divV, val } from '../autograd/engine';
import type { Figure } from '../figure';
import type { Page, PositedFrame } from '../frame';
import { pageFromConfig, frameFromConfig, unit } from '../frame';
import { ScaleType, scaleLeq } from '../scale';
import type { AngleKind, Anchor, Measurement, Part, Reading, UnitClass } from './types';
import { ANCHORS, PARTS, READINGS, crossReadingOf, isCrossPart } from './types';
import { partVector, partVectorV, readingScalar, readingScalarV, anchorDir } from './readings';

/**
 * The scale-type stamp of a cell, or undefined if the cell is not a legal measurement.
 * The single source of truth for the census.
 */
export function stampOf(anchor: Anchor, part: Part, reading: Reading): ScaleType | undefined {
  // CROSS-SELECTED endpoints (types.ts CrossPart): only the projection the endpoint is NOT
  // selected by is a new reading (left-end y, right-end y, lower-end x, upper-end x). Reading the
  // selecting channel itself is lo/hi again (left end's x = left x), and the selected endpoint's
  // distance/bearing are DEFERRED — an explicit census reduction, like frame.{lo,hi}.angle.
  // Stamps as every point projection: interval on the page, ratio against the frame origin.
  if (isCrossPart(part)) {
    if (reading !== crossReadingOf(part)) return undefined;
    return anchor === 'page' ? ScaleType.Interval : ScaleType.Ratio;
  }
  // Page-anchored POINT-CLASS cell (lo/hi/midpoint): no origin ⇒ only projections are defined,
  // and they are INTERVAL (a position on an infinite page has no true zero). magnitude/angle of
  // a point-class cell on the bare page are undefined — the 6 DEAD cells.
  if (anchor === 'page' && part !== 'displacement') {
    if (reading === 'projPar' || reading === 'projPerp') return ScaleType.Interval;
    return undefined;
  }
  // DEFERRED (sorted census, an explicit census reduction — design note 2026-07-16 §4.1): the
  // frame endpoint bearings frame.{lo,hi}.angle. There is no linear order on the circle, so the
  // sorted selectors have no canonical min/max bearing; candidate future treatment: circular mean
  // direction of the pair + angular separation. Documented, not silently dead.
  if (reading === 'angle' && (part === 'lo' || part === 'hi')) return undefined;
  // Otherwise we measure a DIFFERENCE (a displacement, or a point relative to a frame origin):
  // a true zero is present. Bearings/tilts are cyclic; projections and magnitudes are ratio
  // (the sorted |run|/|rise| keep ratio: a difference has a true zero, and sabs preserves it).
  if (reading === 'angle') return ScaleType.Cyclic;
  return ScaleType.Ratio; // projPar, projPerp, magnitude
}

/** The unit class of a reading: bearings are radians, everything else page units. */
export function unitClassOf(reading: Reading): UnitClass {
  return reading === 'angle' ? 'angle' : 'length';
}

/** The angle KIND of an angle cell (sorted census): the displacement's angle is the AXIAL tilt
 *  (doubled angle θ_ax); the midpoint's is a plain BEARING. Undefined for non-angle readings. */
export function angleKindOf(part: Part, reading: Reading): AngleKind | undefined {
  if (reading !== 'angle') return undefined;
  return part === 'displacement' ? 'axial' : 'bearing';
}

/**
 * Plain-English label (v2 user request — no ∥/⊥/disp/mag glyphs in the UI). Under the v1 geometry
 * (directions ∥ x-axis) projPar reads as x and projPerp as y. Frame-anchored cells are prefixed
 * 'fr·' — but a merged carrier takes the UNPREFIXED label when a page cell is among its aliases
 * (see carriers()), so the prefix only ever shows where frame and page genuinely differ.
 * Sorted census: lo/hi labels name the SORTED channel value (left/right x, lower/upper y,
 * near/far dist); the displacement's unsigned projections are |run|/|rise| and its axial angle
 * is 'tilt' (the axial meaning IS the definition — glossary text explains it).
 */
export function labelOf(anchor: Anchor, part: Part, reading: Reading): string {
  const prefix = anchor === 'frame' ? 'fr·' : '';
  if (part === 'displacement') {
    const name = { projPar: '|run|', projPerp: '|rise|', magnitude: 'length', angle: 'tilt' }[reading];
    return `${prefix}${name}`;
  }
  if (part === 'midpoint') {
    const rd = { projPar: 'x', projPerp: 'y', magnitude: 'dist', angle: 'angle' }[reading];
    return `${prefix}mid ${rd}`;
  }
  if (isCrossPart(part)) {
    const end = { loPar: 'left end', hiPar: 'right end', loPerp: 'lower end', hiPerp: 'upper end' }[part];
    return `${prefix}${end} ${reading === 'projPar' ? 'x' : 'y'}`;
  }
  const name = {
    lo: { projPar: 'left x', projPerp: 'lower y', magnitude: 'near dist', angle: 'angle' },
    hi: { projPar: 'right x', projPerp: 'upper y', magnitude: 'far dist', angle: 'angle' },
  }[part][reading];
  return `${prefix}${name}`;
}

function makeMeasurement(anchor: Anchor, part: Part, reading: Reading, stamp: ScaleType): Measurement {
  const id = `${anchor}.${part}.${reading}`;
  return {
    id,
    label: labelOf(anchor, part, reading),
    anchor,
    part,
    reading,
    stamp,
    unitClass: unitClassOf(reading),
    angleKind: angleKindOf(part, reading),
    derived: isCrossPart(part),
    extract(f: Figure, frame: PositedFrame = frameFromConfig(), page: Page = pageFromConfig(), epsSort?: number) {
      const dir = anchorDir(anchor, page.direction, frame.direction);
      const out = new Float64Array(N_ITEMS);
      for (let i = 0; i < N_ITEMS; i++) {
        out[i] = readingScalar(f, i, anchor, part, reading, dir, frame, epsSort);
      }
      return out;
    },
    extractValue(leaves: Value[], frame: PositedFrame = frameFromConfig(), page: Page = pageFromConfig()) {
      const dir = anchorDir(anchor, page.direction, frame.direction);
      const out: Value[] = new Array(N_ITEMS);
      for (let i = 0; i < N_ITEMS; i++) {
        out[i] = readingScalarV(leaves, i, anchor, part, reading, dir, frame);
      }
      return out;
    },
    // W3.2 radius gate — ANGLE readings only: each item's weight is ρ²/(ρ²+θ_b²) of the SAME part
    // vector whose bearing atan2 reads. A bearing with no visible radial extent (a point at the
    // frame origin; a collapsed segment's tilt) smoothly carries no weight — closing the atan2
    // origin discontinuity (the origin-parking cliff, PROGRESS 2026-07-13). ρ² is smooth: no sqrt.
    // Sorted census: the surviving angle cells are tilt (part vector = displacement, ρ² = ‖d‖² —
    // exchange-invariant bit-exactly) and fr·mid angle (midpoint radius — commutative, invariant);
    // the endpoint-bearing gates died with their deferred cells (lo/hi never reach here).
    visWeights:
      reading !== 'angle'
        ? undefined
        : (f: Figure, thetaB: number, frame: PositedFrame = frameFromConfig()) => {
            const out = new Float64Array(N_ITEMS);
            const t2 = thetaB * thetaB;
            for (let i = 0; i < N_ITEMS; i++) {
              const pv = partVector(f, i, anchor, part, frame);
              const r2 = pv.x * pv.x + pv.y * pv.y;
              out[i] = r2 / (r2 + t2);
            }
            return out;
          },
    visWeightsValue:
      reading !== 'angle'
        ? undefined
        : (leaves: Value[], thetaB: number, frame: PositedFrame = frameFromConfig()) => {
            const out: Value[] = new Array(N_ITEMS);
            for (let i = 0; i < N_ITEMS; i++) {
              const pv = partVectorV(leaves, i, anchor, part, frame);
              const r2 = addV(mulV(pv.x, pv.x), mulV(pv.y, pv.y));
              out[i] = divV(r2, addV(r2, val(thetaB * thetaB)));
            }
            return out;
          },
  };
}

/** All 32 live measurements keyed by id, built fresh. */
export function buildRegistry(): ReadonlyMap<string, Measurement> {
  const map = new Map<string, Measurement>();
  for (const anchor of ANCHORS) {
    for (const part of PARTS) {
      for (const reading of READINGS) {
        const stamp = stampOf(anchor, part, reading);
        if (stamp === undefined) continue;
        const m = makeMeasurement(anchor, part, reading, stamp);
        map.set(m.id, m);
      }
    }
  }
  return map;
}

/** The default registry (config anchors). */
export const REGISTRY: ReadonlyMap<string, Measurement> = buildRegistry();

export const LIVE_COUNT = 32;

/** The 32 undefined cell ids (6 dead + 2 deferred + 24 cross cells that repeat lo/hi or are deferred), computed (not hard-coded) so the test can
 *  diff against the product. */
export const UNDEFINED_IDS: readonly string[] = (() => {
  const ids: string[] = [];
  for (const anchor of ANCHORS) {
    for (const part of PARTS) {
      for (const reading of READINGS) {
        if (stampOf(anchor, part, reading) === undefined) ids.push(`${anchor}.${part}.${reading}`);
      }
    }
  }
  return ids;
})();

export function getMeasurement(id: string): Measurement {
  const m = REGISTRY.get(id);
  if (!m) throw new Error(`Unknown measurement id: ${id}`);
  return m;
}

export function liveMeasurements(): Measurement[] {
  return [...REGISTRY.values()];
}

// ── v2 distinct-carrier layer ────────────────────────────────────────────────────

/** One DISTINCT carrier: an equivalence class of extensionally-equal measurement cells. */
export interface Carrier {
  /** Canonical id — the max-stamp member's id (ties broken toward the page anchor). */
  readonly id: string;
  /** Plain-English label; unprefixed when a page cell is in the class (it reads the same vector). */
  readonly label: string;
  /** The MAX stamp across merged members (a frame reading can upgrade a page projection to ratio). */
  readonly stamp: ScaleType;
  readonly unitClass: UnitClass;
  /** The merged-away member ids (empty when the cell is already unique). */
  readonly aliases: readonly string[];
  /** The canonical member's extraction paths (all members extract the SAME vector by construction). */
  readonly measurement: Measurement;
  /** A function of other readings (Measurement.derived): may carry, is never charged as data ink.
   *  Every member of a class agrees (cross parts only merge with the same cross part). */
  readonly derived: boolean;
}

/** The extensional-equivalence class key of a cell under the configured geometry (structural).
 *  `dirsAxisParallel` = parallel in EITHER sense; `dirsParallel` = same sense only. */
function classKey(
  m: Measurement,
  dirsParallel: boolean,
  dirsAxisParallel: boolean,
  originAtPage: boolean,
): string {
  if (m.part === 'displacement') {
    // magnitude ignores anchor AND direction; the other displacement readings are UNSIGNED/AXIAL
    // since the sorted census (|run|, |rise|, θ_ax) and depend only on the direction's AXIS —
    // sabs and the doubled angle erase the anti-parallel negation, so EITHER-SENSE parallelism
    // merges them (rule change recorded in CONCEPT §5; anti-parallel frames now merge these).
    if (m.reading === 'magnitude') return 'disp.magnitude';
    if (dirsAxisParallel) return `disp.${m.reading}`;
    return m.id;
  }
  // point-class parts (lo/hi/mid): the sort commutes with the origin shift (smin(a−o,b−o) =
  // smin(a,b)−o), so the point rule carries over VERBATIM — page ≡ frame only at origin 0 and
  // SAME-SENSE parallel directions (a reversed sense sends left x ↦ −(right x): a negation-SWAP
  // between distinct carriers, not extensional equality) — and only for projections (page
  // point-class magnitude/angle don't exist).
  if (dirsParallel && originAtPage && (m.reading === 'projPar' || m.reading === 'projPerp')) {
    return `point.${m.part}.${m.reading}`;
  }
  return m.id;
}

/**
 * The FULL deduped distinct-carrier set for the configured geometry, ignoring the disabled list.
 * The UI's readings strip lists THIS set (a disabled carrier must stay listed to be re-enabled);
 * scoring consumers use `carriers(cfg)`, which applies the exploration filter.
 */
export function allCarriers(cfg: Config = config): Carrier[] {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const eps = cfg.eps.geom;
  const uf = unit(frame.direction);
  const up = unit(page.direction);
  // axis-parallel = parallel in EITHER sense (the unsigned/axial displacement channels only see
  // the axis); same-sense parallel is the stricter condition the point-class merge needs
  // (anti-parallel point readings NEGATE, so they are not extensionally equal).
  const dirsAxisParallel = Math.abs(uf[0] * up[1] - uf[1] * up[0]) <= eps;
  const dirsParallel = dirsAxisParallel && uf[0] * up[0] + uf[1] * up[1] > 0;
  const originAtPage = Math.abs(frame.origin[0]) <= eps && Math.abs(frame.origin[1]) <= eps;

  const groups = new Map<string, Measurement[]>();
  for (const m of REGISTRY.values()) {
    const key = classKey(m, dirsParallel, dirsAxisParallel, originAtPage);
    const g = groups.get(key);
    if (g) g.push(m);
    else groups.set(key, [m]);
  }

  const out: Carrier[] = [];
  for (const members of groups.values()) {
    // canonical = the member every other member's stamp reads down from (max stamp);
    // on a stamp tie prefer the page anchor (keeps ids like 'page.displacement.magnitude' stable)
    let canonical = members[0]!;
    for (const m of members.slice(1)) {
      if (!scaleLeq(m.stamp, canonical.stamp)) canonical = m;
      else if (m.stamp === canonical.stamp && m.anchor === 'page' && canonical.anchor === 'frame') canonical = m;
    }
    const pageMember = members.find((m) => m.anchor === 'page');
    out.push({
      id: canonical.id,
      label: (pageMember ?? canonical).label, // unprefixed where a page cell reads the same vector
      stamp: canonical.stamp,
      unitClass: canonical.unitClass,
      aliases: members.filter((m) => m !== canonical).map((m) => m.id),
      measurement: canonical,
      derived: canonical.derived,
    });
  }
  return out;
}

/**
 * The ACTIVE distinct-carrier census: allCarriers(cfg) minus cfg.carriers.disabled (exploration
 * knob — see config). The reward, the LSE means, the data-ink penalty, and the panel counts all
 * run over THIS set, never the raw census, so an excluded reading vanishes from every consumer at
 * once. The filter runs AFTER dedup/merging: a carrier is toggled by its canonical id (or,
 * leniently, by any merged-away alias — they denote the same reading), and disabling it removes
 * its aliases with it. FIXED-mode guard: a disabled id that resolves one of the configured
 * fixedCarriers is ignored for that carrier — the fixed objective needs its carrier to exist.
 */
export function carriers(cfg: Config = config): Carrier[] {
  const all = allCarriers(cfg);
  const off = new Set(cfg.carriers?.disabled ?? []);
  if (off.size === 0) return all;
  const hits = (c: Carrier, set: ReadonlySet<string>): boolean =>
    set.has(c.id) || c.aliases.some((a) => set.has(a));
  const keep = cfg.scoring === 'fixed' ? new Set(Object.values(cfg.fixedCarriers)) : null;
  return all.filter((c) => !hits(c, off) || (keep !== null && hits(c, keep)));
}

/**
 * Normalize a disabled-ids list to CANONICAL distinct-carrier ids: merged-away aliases resolve to
 * their carrier's canonical id, unknown/stale ids drop out, duplicates collapse. The UI applies
 * this at its prefs/config boundary so the readings strip (which keys chips by canonical id) and
 * the census filter (which is lenient about aliases) can never disagree — without it, a stored
 * alias id would exclude a reading whose chip still renders "on", and toggling the chip (canonical
 * id only) could never clear the alias. Scoring itself keeps the lenient filter in carriers().
 */
export function canonicalDisabledIds(ids: readonly string[], cfg: Config = config): string[] {
  const all = allCarriers(cfg);
  const out = new Set<string>();
  for (const id of ids) {
    const c = all.find((k) => k.id === id || k.aliases.includes(id));
    if (c) out.add(c.id);
  }
  return [...out];
}

/** Resolve a measurement id (canonical OR merged-away alias) to its distinct carrier. */
export function carrierFor(id: string, all: readonly Carrier[]): Carrier {
  const c = all.find((k) => k.id === id || k.aliases.includes(id));
  if (!c) throw new Error(`No distinct carrier for measurement id: ${id}`);
  return c;
}
