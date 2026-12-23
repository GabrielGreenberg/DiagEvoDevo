// src/core/bonuses/coincidence.ts
//
// The COINCIDENCE bonus (config.bonuses.coincidence, 2026-07-02; moved here from score.ts by the
// 2026-12-04 bonus-registry refactor, formula and tape order unchanged). It rewards ARRANGED
// equality: pairs of a relation's commensurable carriers — same unit class AND same angleKind
// (sorted census) — that the figure makes return the SAME number in the SAME page units
// (grounded vertical bars: upper-y ≡ |rise| ≡ length). Per relation R:
//   pairScore = eq(c₁,c₂) · q₁^p · q₂^p          (weak)
//   pairScore = eq · strongOverlap · q₁^p · q₂^p  (strong: the two readings' measurement paths
//                                                  coincide as ink — tells an AXIS from a COLLAPSE)
//   relationCoin(R) = mean-form LSE over pairScores; term = weight · Σ_R relationCoin(R)
// Pairs reuse the already-extracted carrier vectors and already-computed cells (no
// re-extraction); eq is cached per pair across relations; the overlap comes from the shared
// per-eval PathCacheValue. Angle-class pairs have no linear ink-path and keep the weak formula in
// strong mode. Mode 'weak' builds a bit-identical tape to v2.2.

import type { Value } from '../autograd/engine';
import { val, add, mul, pow } from '../autograd/engine';
import type { Config } from '../../config';
import type { UnitClass, AngleKind } from '../measurements/types';
import type { Carrier } from '../measurements/registry';
import { lseMean, lseMeanN, eqGauss, eqGaussN } from '../fidelity/ladder';
import { pairKey } from '../pathCache';
import type { Bonus, BonusContextExact, BonusContextValue, BonusBreakdown, CoincidencePair } from './registry';

/** May a and b form an agreement pair? eq needs SHARED units: the same unit class AND (sorted
 *  census) the same angleKind — axial half-turn radians and bearing radians are incommensurable
 *  numbers. And, under derived = 'exempt' (config), neither may be a DERIVED reading: a function
 *  of other readings by definition asserts no equality of its own (config comment). */
export function pairable(a: Carrier, b: Carrier, derived: 'exempt' | 'paired' = 'exempt'): boolean {
  if (a.unitClass !== b.unitClass) return false;
  if (a.measurement.angleKind !== b.measurement.angleKind) return false;
  if (derived === 'exempt' && (a.derived || b.derived)) return false;
  return true;
}

/** σ_eq for a unit class: ABSOLUTE page units for lengths/positions, radians for angles. Angle
 *  pairs route by angleKind (the pair gate guarantees both members share it). AXIAL carriers live
 *  on the doubled circle, so they take the doubled σ (sigmaEqAngleAxial), mirroring
 *  thetaFor/spreadFloorFor in fidelity/rungs.ts. */
export function sigmaEqFor(unit: UnitClass, angleKind: AngleKind | undefined, cfg: Config): number {
  if (unit !== 'angle') return cfg.bonuses.coincidence.sigmaEqLen;
  return angleKind === 'axial'
    ? cfg.bonuses.coincidence.sigmaEqAngleAxial
    : cfg.bonuses.coincidence.sigmaEqAngle;
}

export const coincidence: Bonus = {
  name: 'coincidence',
  weight: (cfg) => cfg.bonuses.coincidence.weight,

  value(ctx: BonusContextValue, weight: number): Value {
    const { cfg, cells } = ctx;
    const coin = cfg.bonuses.coincidence;
    const p = coin.fidelityGateP;
    const eqCache = new Map<string, Value>();
    // Strong-mode ink machinery: the SHARED per-eval builder. At defaults this call is its first
    // (and only) construction site — the historical tape point.
    const strongMode = coin.mode === 'strong';
    if (strongMode) ctx.paths.ensure();
    let coinSum: Value = val(0);
    for (const { rel, cands } of ctx.perRel) {
      const pairScores: Value[] = [];
      for (let i = 0; i < cands.length; i++) {
        for (let j = i + 1; j < cands.length; j++) {
          const a = cands[i]!;
          const b = cands[j]!;
          // eq needs SHARED units: same unit class AND (sorted census) same angleKind — axial
          // half-turn radians and bearing radians are incommensurable numbers.
          if (!pairable(a, b, coin.derived)) continue;
          const key = pairKey(a, b);
          let eq = eqCache.get(key);
          if (eq === undefined) {
            const ca = cells.get(a.id)!;
            const cb = cells.get(b.id)!;
            // W3.2: an angle-pair item counts toward equality only as far as BOTH bearings are
            // visible (pair weight wa·wb); length pairs are ungated (both w undefined).
            const pairW = ca.w && cb.w ? ca.w.map((x, k) => mul(x, cb.w![k]!)) : undefined;
            eq = eqGauss(ca.c, cb.c, sigmaEqFor(a.unitClass, a.measurement.angleKind, cfg), pairW);
            eqCache.set(key, eq);
          }
          const qa = cells.get(a.id)!.q.get(rel.key)!;
          const qb = cells.get(b.id)!.q.get(rel.key)!;
          const ov = strongMode ? ctx.paths.overlap(a, b) : null;
          const gq = mul(pow(qa, p), pow(qb, p));
          pairScores.push(ov !== null ? mul(eq, mul(ov, gq)) : mul(eq, gq));
        }
      }
      if (pairScores.length > 0) coinSum = add(coinSum, lseMean(pairScores, cfg.aggregation.beta));
    }
    return mul(val(weight), coinSum);
  },

  exact(ctx: BonusContextExact, weight: number, bd: BonusBreakdown): number {
    const { cfg, cells } = ctx;
    const coin = cfg.bonuses.coincidence;
    const p = coin.fidelityGateP;
    const eqCache = new Map<string, number>();
    const strongMode = coin.mode === 'strong';
    if (strongMode) ctx.paths.ensure();
    let coinSum = 0;
    for (const { rel, cands } of ctx.perRel) {
      const pairScores: number[] = [];
      const pairRows: CoincidencePair[] = [];
      for (let i = 0; i < cands.length; i++) {
        for (let j = i + 1; j < cands.length; j++) {
          const a = cands[i]!;
          const b = cands[j]!;
          if (!pairable(a, b, coin.derived)) continue;
          const key = pairKey(a, b);
          let eq = eqCache.get(key);
          if (eq === undefined) {
            const ca = cells.get(a.id)!;
            const cb = cells.get(b.id)!;
            const pairW = ca.w && cb.w ? Float64Array.from(ca.w, (x, k) => x * cb.w![k]!) : undefined;
            eq = eqGaussN(ca.c, cb.c, sigmaEqFor(a.unitClass, a.measurement.angleKind, cfg), pairW);
            eqCache.set(key, eq);
          }
          const qa = cells.get(a.id)!.q.get(rel.key)!;
          const qb = cells.get(b.id)!.q.get(rel.key)!;
          const ov = strongMode ? ctx.paths.overlap(a, b) : null;
          const contribution = (ov !== null ? eq * ov : eq) * Math.pow(qa, p) * Math.pow(qb, p);
          pairScores.push(contribution);
          const row: CoincidencePair = {
            key: rel.key,
            a: a.id,
            b: b.id,
            aLabel: a.label,
            bLabel: b.label,
            eq,
            contribution,
          };
          if (ov !== null) row.overlap = ov;
          pairRows.push(row);
        }
      }
      const value = lseMeanN(pairScores, cfg.aggregation.beta);
      bd.relationCoin.push({ key: rel.key, value });
      coinSum += value;
      // Display truncation only (the LSE above used every pair): top 4, contribution > 0.01.
      pairRows.sort((x, y) => y.contribution - x.contribution);
      for (const row of pairRows.slice(0, 4)) if (row.contribution > 0.01) bd.pairs.push(row);
    }
    bd.pairs.sort((x, y) => y.contribution - x.contribution);
    bd.coincidence = weight * coinSum;
    return bd.coincidence;
  },
};
