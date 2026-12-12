// src/core/systems/constraints.ts
//
// SANDBOX CONSTRAINTS (design doc §Sandbox "Constraints" and "Relax"; user request 2026-12-04:
// "fix certain constraints if I want (e.g. length = sales)"). A constraint ties one reading to a role
// — the same four roles an enumerated system uses (core/systems/enumerate.ts):
//
//   • carries values (same way round or reversed), at a scale k that is FREE (refitted from the
//     figure each time the constraint is applied, so the optimizer may change it) or FIXED;
//   • carries label order;
//   • held still, at a free level (whatever the readings' mean is) or at a FIXED level.
//
// A set of constraints IS a (partial) representational system: `constraintSpec` turns it into the
// solver's spec, so holding constraints is the same idealize call that redraws systems — one solver,
// no second constraint engine (CLAUDE.md principle I). Constraints only SHAPE the figure: the score
// never sees them.
//
// Free scales and levels are fitted from the CURRENT figure, so applying constraints moves the
// figure as little as possible; when the figure carries nothing usable yet (a reading that does not
// vary, or varies the wrong way round), the canonical scale of the enumeration is used instead.

import type { Config } from '../../config';
import type { DataSet } from '../data';
import type { Figure } from '../figure';
import { frameFromConfig, pageFromConfig } from '../frame';
import { carriers, type Carrier } from '../measurements/registry';
import { spreadFloorFor } from '../fidelity/rungs';
import { fitScale, rungData } from './extract';
import { canBeNegative, specParts, type Role } from './enumerate';
import { idealize, type IdealizeSpec } from './idealize';
import type { ConstantReading, Correspondence } from './system';

export interface Constraint {
  /** Canonical carrier id. */
  reading: string;
  role: Role;
  /** Held still only: the fixed level (page units, radians for angles). Absent = free level. */
  level?: number;
  /** Carries values only (non-angle readings): the fixed scale k, page units per data unit. Absent = free. */
  scale?: number;
}

/** The solver spec a set of constraints stands for, with free scales fitted to `figure`. Constraints
 *  on readings that are switched off (or unknown) are skipped. */
export function constraintSpec(cs: readonly Constraint[], figure: Figure, data: DataSet, cfg: Config): IdealizeSpec {
  const byId = new Map(carriers(cfg).map((c) => [c.id, c]));
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const correspondences: Correspondence[] = [];
  const constants: ConstantReading[] = [];
  for (const k of cs) {
    const c = byId.get(k.reading);
    if (!c) continue;
    if (k.role === 'still') {
      constants.push(k.level === undefined ? { readings: [c.id] } : { readings: [c.id], value: k.level });
      continue;
    }
    const canonical = specParts({ readings: [c.id], roles: [k.role] }, data, cfg).correspondences[0]!;
    const r = c.measurement.extract(figure, frame, page);
    correspondences.push(fitted(k, c, r, data, canonical, cfg));
  }
  return { correspondences, constants, free: [] };
}

function fitted(k: Constraint, c: Carrier, r: Float64Array, data: DataSet, canonical: Correspondence, cfg: Config): Correspondence {
  const relation = k.role === 'order' ? 'order' : 'sales';
  const g = rungData(relation, data);
  const dir = canonical.direction;
  if (k.role === 'order') {
    const s = fitScale(r, g, 'ord', dir);
    const lv = s.levels!;
    // usable only if the levels actually spread (a reading that barely varies can't seed an order)
    const spread = Math.abs(lv[lv.length - 1]! - lv[0]!);
    const floor = spreadFloorFor(c.unitClass, cfg, c.measurement.angleKind) * cfg.systems.solver.ordGap * (lv.length - 1);
    return spread >= floor ? { ...canonical, scale: s } : canonical;
  }
  if (c.unitClass !== 'angle' && k.scale !== undefined) {
    const lo = Math.min(...data.values);
    const hi = Math.max(...data.values);
    return { ...canonical, scale: { slope: dir * Math.abs(k.scale), intercept: 0, lo, hi } };
  }
  const s = fitScale(r, g, canonical.strength, dir);
  // the figure must already run the right way round, with a visible slope, to set the scale
  const visible = Math.abs(s.slope) * (s.hi - s.lo) >= spreadFloorFor(c.unitClass, cfg, c.measurement.angleKind) * (data.values.length - 1);
  return dir * s.slope > 0 && visible ? { ...canonical, scale: s } : canonical;
}

export interface HoldResult {
  figure: Figure;
  /** Worst constraint residual, in "same number" tolerances (≤ 1 = held). */
  worst: number;
}

/** Move `figure` as little as possible so every constraint holds (no-op for no constraints). */
export function holdConstraints(cs: readonly Constraint[], figure: Figure, data: DataSet, cfg: Config, iterations?: number): HoldResult {
  if (cs.length === 0) return { figure, worst: 0 };
  const spec = constraintSpec(cs, figure, data, cfg);
  const res = idealize(spec, data, cfg, figure, { freeze: false, ...(iterations !== undefined ? { iterations } : {}) });
  const worst = Math.max(0, ...res.residuals.filter((x) => x.role === 'carries' || x.role === 'constant').map((x) => x.rms));
  return { figure: res.figure, worst };
}

/** Constraints that pin a figure to a system: the lead reading of each correspondence (at a free
 *  scale) and every constant reading (at a free level). "Use the figure's system" in the Sandbox. */
export function constraintsFromParts(parts: { correspondences: readonly Correspondence[]; constants: readonly ConstantReading[] }): Constraint[] {
  const out: Constraint[] = [];
  for (const k of parts.correspondences) {
    const reading = k.readings[0];
    if (!reading) continue;
    out.push({ reading, role: k.relation === 'order' ? 'order' : k.direction < 0 ? 'values-reversed' : 'values' });
  }
  for (const k of parts.constants) for (const reading of k.readings.slice(0, 1)) out.push({ reading, role: 'still' });
  return out;
}

/** Can this constraint be applied under cfg (its reading switched on, a role it can take)? */
export function isUsable(k: Constraint, cfg: Config): boolean {
  const c = carriers(cfg).find((x) => x.id === k.reading);
  if (!c) return false;
  if (k.role === 'values-reversed') return canBeNegative(c);
  return true;
}

/** A level typed by a person, in the reading's display units (degrees for angles; a tilt in degrees
 *  of physical slant), as the solver's internal value (radians; tilt on the doubled circle). */
export function levelFromDisplay(c: Carrier, x: number): number {
  if (c.unitClass !== 'angle') return x;
  const rad = (x * Math.PI) / 180;
  return c.measurement.angleKind === 'axial' ? 2 * rad : rad;
}
