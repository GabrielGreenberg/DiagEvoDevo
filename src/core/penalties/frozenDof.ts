// src/core/penalties/frozenDof.ts
//
// Frozen degrees of freedom (CONCEPT.md §8): measurements assigned no datum (baseline height, tilt)
// should carry no across-line variance. Penalize Var(baseline) + circularVar(tilt). Driving these to
// zero installs the shared baseline / common orientation WITHOUT hard-coding "bar chart", and
// upgrades length-comparison into position-on-a-common-scale.
//
// Wired but zero-weighted in v1 (config.penalties.frozenDof = 0). Computes a sane value regardless,
// so enabling the weight (M8) has the intended effect with no code change.

import type { Value } from '../autograd/engine';
import { add } from '../autograd/engine';
import { variance, circularVar } from '../autograd/ops';
import type { Figure } from '../figure';
import { getMeasurement } from '../measurements/registry';
import { varianceN, circularVarN } from '../statsN';
import type { Penalty, PenaltyContext } from './registry';

// Sorted census (2026-07-16): the baseline is the LOWER-Y carrier — the exchange-invariant
// "where the mark meets the ground" of upward bars (the old 'page.start.projPerp' consulted the
// stored endpoint order; its raw value is a Breakdown leaf even at weight 0, so it fell under the
// bit-exact exchange-invariance criterion). MIRROR-SYMMETRY DECISION (recorded, not implicit):
// Var(lower y) alone is NOT closed under the global mirror c ↦ −c (lower y ↦ −upper y — a
// set-level symmetry between distinct carriers), so a mirrored golden's frozenDof value differs
// from the golden's. Accepted for this registered-but-off v1 form; enabling the weight later must
// re-open the question (e.g. a mirror-symmetric combination of lower/upper y).
const BASELINE = 'frame.lo.projPerp'; // lower y = baseline height (a frozen DOF)
// The AXIAL tilt θ_ax (doubled angle): circularVar over θ_ax is automatically invariant under a
// per-mark tilt ↦ tilt+π relabeling — the standard Mardia axial treatment.
const TILT = 'page.displacement.angle'; // axial segment tilt = orientation (a frozen DOF)

export const frozenDof: Penalty = {
  name: 'frozenDof',
  weight: (cfg) => cfg.penalties.frozenDof,
  value(leaves: Value[], ctx: PenaltyContext): Value {
    const baseline = getMeasurement(BASELINE).extractValue(leaves, ctx.frame, ctx.page);
    const tilt = getMeasurement(TILT).extractValue(leaves, ctx.frame, ctx.page);
    return add(variance(baseline), circularVar(tilt, ctx.cfg.eps.circular));
  },
  valueExact(figure: Figure, ctx: PenaltyContext): number {
    const baseline = getMeasurement(BASELINE).extract(figure, ctx.frame, ctx.page);
    const tilt = getMeasurement(TILT).extract(figure, ctx.frame, ctx.page);
    return varianceN(baseline) + circularVarN(tilt, ctx.cfg.eps.circular);
  },
};
