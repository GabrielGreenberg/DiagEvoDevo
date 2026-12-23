// src/core/systems/extract.ts
//
// READ a figure's representational system off its score (design doc §"Representational systems").
// One function serves both uses: describing the built-in systems (their recipe figure on a
// reference dataset) and, later, extracting the system of an evolved figure — so a built-in and an
// extracted system are always stated in exactly the same vocabulary.
//
//   carries   — q ≥ cfg.systems.carryQ for a relation (its best reading: q ≥ leadQ) → a
//               correspondence; its strength is the
//               strongest rung with f ≥ cfg.systems.strengthF; its direction the sign of τ.
//   constant  — carries nothing and salience ≤ cfg.systems.quietSalience.
//   free      — carries nothing but varies visibly: the noise idealization will freeze.
//
// Readings in the same role that return the same numbers (RMS difference within the agreement
// bonus's "same number" tolerance, same unit class and angle kind) are grouped as IDENTITIES, so a
// grounded bar's values line reads "length = upper y = |rise|" — one correspondence, not three.

import type { Config } from '../../config';
import type { DataSet } from '../data';
import type { Figure } from '../figure';
import { frameFromConfig, pageFromConfig } from '../frame';
import { carriers, type Carrier } from '../measurements/registry';
import type { RungName } from '../fidelity/rungs';
import { scoreExact, sharpnessOf, type Breakdown, type CarrierScore } from '../score';
import { occlusionOf } from '../occlusion';
import { orderVector } from '../data';
import type { ConstantReading, Correspondence, ReadingScale, RelationKey } from './system';
import { sigmaEqFor } from '../bonuses/coincidence';
import { unwrapAtGapN } from '../fidelity/circular';

export interface ExtractedParts {
  correspondences: Correspondence[];
  constants: ConstantReading[];
  free: string[];
  breakdown: Breakdown;
}

const RUNG_ORDER: RungName[] = ['ratio', 'int', 'ord'];

function rms(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s / a.length);
}

/** "Same number" tolerance for a reading: the agreement bonus's σ_eq for its unit class and, for
 *  angles, its angle kind (a tilt is a doubled angle, so its tolerance doubles). */
export function tolFor(c: Carrier, cfg: Config): number {
  const k = cfg.bonuses.coincidence;
  if (c.unitClass !== 'angle') return k.sigmaEqLen;
  return c.measurement.angleKind === 'axial' ? k.sigmaEqAngleAxial : k.sigmaEqAngle;
}

/** The data vector a correspondence reads: the values for sales, the label positions for order. */
export function rungData(relation: RelationKey, data: DataSet): Float64Array {
  return relation === 'order' ? orderVector() : Float64Array.from(data.values);
}

/** Item indices sorted by g ascending (stable). */
function argsort(g: Float64Array): number[] {
  return Array.from(g, (_, i) => i).sort((a, b) => g[a]! - g[b]! || a - b);
}

/** Fit a correspondence's scale (see ReadingScale): through the origin for a ratio rung, least
 *  squares for interval, equal-step levels fitted to the sorted readings for ordinal. */
export function fitScale(r: Float64Array, g: Float64Array, strength: RungName, direction: 1 | -1): ReadingScale {
  const n = g.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of g) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  if (strength === 'ratio') {
    let rg = 0;
    let gg = 0;
    for (let i = 0; i < n; i++) {
      rg += r[i]! * g[i]!;
      gg += g[i]! * g[i]!;
    }
    return { slope: gg > 0 ? rg / gg : 0, intercept: 0, lo, hi };
  }
  let mr = 0;
  let mg = 0;
  for (let i = 0; i < n; i++) {
    mr += r[i]! / n;
    mg += g[i]! / n;
  }
  let cov = 0;
  let vg = 0;
  for (let i = 0; i < n; i++) {
    cov += (r[i]! - mr) * (g[i]! - mg);
    vg += (g[i]! - mg) ** 2;
  }
  const slope = vg > 0 ? cov / vg : 0;
  const scale: ReadingScale = { slope, intercept: mr - slope * mg, lo, hi };
  if (strength === 'ord') {
    // an order's licensed image is EQUAL STEPS (CONCEPT §8, 2026-12-20): the levels are the
    // least-squares equal-step fit a + b·k to the sorted readings (exactly even readings come back
    // as they are; a jittered template's uneven steps are not kept as if the data had fixed them)
    const sorted = Array.from(r).sort((a, b) => direction * (a - b));
    const mk = (n - 1) / 2;
    let ms = 0;
    for (const x of sorted) ms += x / n;
    let sk = 0;
    let kk = 0;
    for (let k = 0; k < n; k++) {
      sk += (k - mk) * (sorted[k]! - ms);
      kk += (k - mk) ** 2;
    }
    const b = kk > 0 ? sk / kk : 0;
    scale.levels = sorted.map((_, k) => ms + b * (k - mk));
  }
  return scale;
}

/** The readings a scale asks for on a NEW data vector g (see ReadingScale for what is kept). */
export function scaleTargets(scale: ReadingScale, strength: RungName, g: Float64Array): Float64Array {
  const out = new Float64Array(g.length);
  if (strength === 'ord' && scale.levels && scale.levels.length === g.length) {
    argsort(g).forEach((item, k) => (out[item] = scale.levels![k]!));
    return out;
  }
  if (strength === 'ratio') {
    let top = 0;
    for (const x of g) top = Math.max(top, Math.abs(x));
    const ref = Math.max(Math.abs(scale.lo), Math.abs(scale.hi));
    const k = top > 0 ? (scale.slope * ref) / top : 0;
    for (let i = 0; i < g.length; i++) out[i] = k * g[i]!;
    return out;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of g) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  const rLo = scale.intercept + scale.slope * scale.lo;
  const rHi = scale.intercept + scale.slope * scale.hi;
  for (let i = 0; i < g.length; i++) out[i] = hi > lo ? rLo + ((g[i]! - lo) / (hi - lo)) * (rHi - rLo) : rLo;
  return out;
}

/** Greedy identity grouping: ids in the given order (best first); each joins the first group whose
 *  representative returns the same numbers. */
function groupIdentities(
  ids: readonly string[],
  vec: ReadonlyMap<string, Float64Array>,
  byId: ReadonlyMap<string, Carrier>,
  cfg: Config,
): string[][] {
  const groups: string[][] = [];
  for (const id of ids) {
    const c = byId.get(id)!;
    const g = groups.find((grp) => {
      const r = byId.get(grp[0]!)!;
      return (
        r.unitClass === c.unitClass &&
        r.measurement.angleKind === c.measurement.angleKind &&
        rms(vec.get(grp[0]!)!, vec.get(id)!) <= tolFor(c, cfg)
      );
    });
    if (g) g.push(id);
    else groups.push([id]);
  }
  return groups;
}

/** The visibility-gate sharpness roles are read at (config systems.readSharpness; default 1). */
export const readSharpness = (cfg: Config): number => cfg.systems.readSharpness ?? 1;
/** cfg the roles are read on: the score's gate set to the reading sharpness, and no item
 *  visibility (salience.occlusion, core/occlusion.ts). The reader asks WHAT each reading says;
 *  whether the reader can find every item is the score's business. Reading roles through it made a
 *  partly hidden system (swapped bars whose small values overlap) read as some other system, or
 *  none, so it vanished from the database instead of ranking low. */
export const readCfg = (cfg: Config): Config => ({
  ...cfg,
  salience: { ...cfg.salience, sharpness: readSharpness(cfg), occlusion: { ...occlusionOf(cfg), on: false } },
});
/** Does the score's own breakdown already read like readCfg? */
const readsAsScored = (cfg: Config): boolean => readSharpness(cfg) === sharpnessOf(cfg) && !occlusionOf(cfg).on;

export function extractParts(figure: Figure, data: DataSet, cfg: Config): ExtractedParts {
  const t = cfg.systems;
  const breakdown = scoreExact(figure, data, cfg);
  // Roles are READ on the graded visibility gate (config systems.readSharpness), not the score's
  // pass/fail one: carryQ / quietSalience are calibrated there, and a saturated gate lets readings
  // that agree with the data only by accident on this one dataset (a fan's horizontal run, a bar's
  // midpoint distance) cross carryQ and enter the system as false correspondences.
  // Nor through item visibility (readCfg).
  const read = readsAsScored(cfg) ? breakdown : scoreExact(figure, data, readCfg(cfg));
  const all = carriers(cfg);
  const byId = new Map(all.map((c) => [c.id, c]));
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const vec = new Map(all.map((c) => [c.id, c.measurement.extract(figure, frame, page)]));

  const salience = new Map<string, number>();
  for (const rel of read.relations) for (const m of rel.carriers) salience.set(m.id, m.salience);

  const carrying = new Set<string>();
  const correspondences: Correspondence[] = [];
  for (const rel of read.relations) {
    // already sorted by q, best first. A relation's LEAD reading counts as carrying down to leadQ:
    // zeroing out readings that contribute only slightly must never zero out the encoding itself
    // (a jittered dot plot's height ↔ value can sit below carryQ while still being what carries).
    const hits = rel.carriers.filter((m, i) => m.q >= t.carryQ || (i === 0 && m.q >= t.leadQ));
    const strengthOf = (m: CarrierScore): RungName =>
      RUNG_ORDER.find((r) => (m.rungs.find((x) => x.name === r)?.f ?? 0) >= t.strengthF) ?? 'ord';
    // group within the same direction AND strength, so one line never mixes "reversed" and not
    for (const dir of [1, -1] as const) {
      for (const strength of RUNG_ORDER) {
        const ids = hits
          .filter((m) => (m.signedTau >= 0 ? 1 : -1) === dir && strengthOf(m) === strength)
          .map((m) => m.id);
        for (const grp of groupIdentities(ids, vec, byId, cfg)) {
          const rep = rel.carriers.find((m) => m.id === grp[0])!;
          const relation = rel.key as RelationKey;
          correspondences.push({
            relation,
            readings: grp,
            strength,
            direction: dir,
            quality: rep.q,
            scale: fitScale(vec.get(grp[0]!)!, rungData(relation, data), strength, dir),
          });
        }
      }
    }
    for (const m of hits) carrying.add(m.id);
  }
  correspondences.sort((a, b) => (a.relation === b.relation ? b.quality - a.quality : a.relation === 'sales' ? -1 : 1));

  const idle = all.map((c) => c.id).filter((id) => !carrying.has(id));
  const quietIds = idle.filter((id) => (salience.get(id) ?? 0) <= t.quietSalience);
  const free = idle.filter((id) => (salience.get(id) ?? 0) > t.quietSalience);
  const constants: ConstantReading[] = groupIdentities(quietIds, vec, byId, cfg).map((grp) => {
    const v = vec.get(grp[0]!)!;
    // angles wrap (a vertical tilt sits at ±π on the doubled circle): take the CIRCULAR mean
    if (byId.get(grp[0]!)!.unitClass === 'angle') {
      let cs = 0;
      let sn = 0;
      for (const x of v) {
        cs += Math.cos(x);
        sn += Math.sin(x);
      }
      return { readings: grp, value: Math.atan2(sn, cs) };
    }
    let s = 0;
    for (const x of v) s += x;
    return { readings: grp, value: s / v.length };
  });

  return { correspondences, constants, free, breakdown };
}

/**
 * How far a drawing's HELD-STILL readings are from exactly still: the widest range over the parts'
 * constants, read off the ink with the true min/max (solver.drawEpsSort) and on the circle for
 * angles, in units of the reading's σ_eq. 0 = every reading the parts call constant is exactly
 * constant. Gabriel (2026-12-12): fixing the roles must fix the drawing — so when several specs read
 * back as one system, the one whose drawing holds every constant EXACTLY represents it (a spec that
 * leaves the baseline free can land within the quiet threshold yet visibly off the axis).
 */
export function constantSpread(parts: Pick<ExtractedParts, 'constants'>, figure: Figure, cfg: Config): number {
  const byId = new Map(carriers(cfg).map((c) => [c.id, c]));
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  let worst = 0;
  for (const k of parts.constants)
    for (const id of k.readings) {
      const c = byId.get(id);
      if (!c) continue;
      const raw = c.measurement.extract(figure, frame, page, cfg.systems.solver.drawEpsSort);
      const v = c.unitClass === 'angle' ? unwrapAtGapN(raw) : raw;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < v.length; i++) {
        lo = Math.min(lo, v[i]!);
        hi = Math.max(hi, v[i]!);
      }
      worst = Math.max(worst, (hi - lo) / sigmaEqFor(c.unitClass, c.measurement.angleKind, cfg));
    }
  return worst;
}
