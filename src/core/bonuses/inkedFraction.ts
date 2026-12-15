// src/core/bonuses/inkedFraction.ts
//
// The INKED-FRACTION (self-demonstration) bonus (config.bonuses.inkedFraction, look-based scoring
// L2, 2026-07-20; moved here from score.ts by the 2026-12-04 bonus-registry refactor, formula and
// tape order unchanged). Per relation R, over R's candidate carriers that HAVE a measurement path
// (no-path carriers simply don't participate — no zero-dilution):
//   F_m       = the inked fraction of m's measurement path (measurements/paths.ts inkedFraction)
//   relInk(R) = mean-form LSE over [ F_m · q_m^gateP ];  term = weight · Σ_R relInk(R)
// The Value path skips an empty relation's add; the exact path pushes an entry for EVERY relation
// (lseMeanN([]) = 0) — the coincidence pairScores.length asymmetry, kept verbatim.

import { markGateOf } from '../measurements/paths';
import type { Value } from '../autograd/engine';
import { val, add, mul, pow } from '../autograd/engine';
import { lseMean, lseMeanN } from '../fidelity/ladder';
import type { Bonus, BonusContextExact, BonusContextValue, BonusBreakdown, InkedFractionBreakdown } from './registry';

export const inkedFraction: Bonus = {
  name: 'inkedFraction',
  weight: (cfg) => cfg.bonuses.inkedFraction.weight,

  value(ctx: BonusContextValue, weight: number): Value {
    const { cfg, cells } = ctx;
    const ik = cfg.bonuses.inkedFraction;
    // is the measurement path DRAWN? — a visible mark is ink (config bonuses.coincidence.markTheta)
    const mk = markGateOf(cfg);
    const pp = ctx.paths.ensure();
    let inkSum: Value = val(0);
    for (const { rel, cands } of ctx.perRel) {
      const contribs: Value[] = [];
      for (const car of cands) {
        const F = pp.inkedFraction(car.measurement, ik.inkWidth, ik.samples, mk.theta, cfg.eps.length, cfg.eps.absSmooth, mk.k);
        if (F === null) continue;
        const q = cells.get(car.id)!.q.get(rel.key)!;
        contribs.push(mul(F, pow(q, ik.gateP)));
      }
      if (contribs.length > 0) inkSum = add(inkSum, lseMean(contribs, cfg.aggregation.beta));
    }
    return mul(val(weight), inkSum);
  },

  exact(ctx: BonusContextExact, weight: number, bd: BonusBreakdown): number {
    const { cfg, cells } = ctx;
    const ik = cfg.bonuses.inkedFraction;
    const mk = markGateOf(cfg);
    const pp = ctx.paths.ensure();
    const inkBd: InkedFractionBreakdown = { total: 0, relations: [], carriers: [] };
    let inkSum = 0;
    for (const { rel, cands } of ctx.perRel) {
      const contribs: number[] = [];
      const rows: { id: string; fraction: number; contribution: number }[] = [];
      for (const car of cands) {
        const F = pp.inkedFraction(car.measurement, ik.inkWidth, ik.samples, mk.theta, cfg.eps.length, cfg.eps.absSmooth, mk.k);
        if (F === null) continue;
        const q = cells.get(car.id)!.q.get(rel.key)!;
        const contribution = F * Math.pow(q, ik.gateP);
        contribs.push(contribution);
        rows.push({ id: car.id, fraction: F, contribution });
      }
      const value = lseMeanN(contribs, cfg.aggregation.beta);
      inkBd.relations.push({ relation: rel.key, value });
      inkSum += value;
      // Display truncation only (the LSE above used every candidate): top 4, contribution > 0.01.
      rows.sort((x, y) => y.contribution - x.contribution);
      for (const row of rows.slice(0, 4)) if (row.contribution > 0.01) inkBd.carriers.push(row);
    }
    inkBd.carriers.sort((x, y) => y.contribution - x.contribution);
    inkBd.total = weight * inkSum;
    bd.inkedFraction = inkBd;
    return inkBd.total;
  },
};
