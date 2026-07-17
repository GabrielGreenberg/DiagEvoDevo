// src/optim/anneal.ts
//
// W2.3 graduated continuation (the anneal schedule, extracted from session.ts and generalized).
// The v1 insight — anneal the ordinal temperature T so gradient descent can SORT — is one
// instance of graduated non-convexity (Blake & Zisserman 1987): optimize a smoothed landscape
// and track the solution as the smoothing sharpens. The W1/W2 measurements identified the other
// sharpness constants whose small final values create narrow late-stage valleys:
//
//   • the coincidence kernels σ_path / σ_eq (gradient reach ~2–3σ ≈ 10–15 pu: a baseline
//     floating 30 pu off the axis feels e^{−18} ≈ nothing — the fold episode's missing pull);
//   • the LSE sharpness β (winner-take-all at 8; a soft early β lets near-miss carriers stay in
//     gradient contention while the figure is still forming).
//
// Every schedule follows the SAME law as the v1 T anneal, on the trajectory's own clock:
//   v(k) = final + (start − final)·e^(−k/τ)      (works in either direction: σ falls, β rises)
//
// DEFAULT OFF (config.anneal.gnc.enabled = false): flipping it on changes the certified session
// dynamics, so promotion follows the strong-coincidence precedent — full `npm run accept`
// certification first, then the default flip. The T anneal keeps its v1 behavior unchanged.

import { config, type Config } from '../config';

/** The shared continuation law: exponential approach from `start` to `final` on clock k/τ. */
export function annealValue(final: number, start: number, k: number, tau: number): number {
  return final + (start - final) * Math.exp(-k / tau);
}

/**
 * The config a trajectory at step k optimizes against. Pure — never mutates `cfg`; returns `cfg`
 * itself when annealing is disabled (no spurious tape rebuilds from object identity churn).
 */
export function annealedConfig(cfg: Config = config, k = 0): Config {
  const a = cfg.anneal;
  if (!a || !a.enabled) return cfg;
  const T = annealValue(cfg.T, a.tStart, k, a.tau);
  if (!a.gnc?.enabled) return { ...cfg, T };
  const g = a.gnc;
  return {
    ...cfg,
    T,
    aggregation: {
      ...cfg.aggregation,
      beta: annealValue(cfg.aggregation.beta, g.betaStart, k, a.tau),
    },
    bonuses: {
      ...cfg.bonuses,
      coincidence: {
        ...cfg.bonuses.coincidence,
        sigmaPath: annealValue(cfg.bonuses.coincidence.sigmaPath, g.sigmaPathStart, k, a.tau),
        sigmaEqLen: annealValue(cfg.bonuses.coincidence.sigmaEqLen, g.sigmaEqLenStart, k, a.tau),
        sigmaEqAngle: annealValue(
          cfg.bonuses.coincidence.sigmaEqAngle,
          g.sigmaEqAngleStart,
          k,
          a.tau,
        ),
        // Axial twin at the DOUBLED scale (a physical tilt difference δ reads as 2δ in θ_ax):
        // anneals from 2× the bearing start to the 2× certified final so annealed sessions keep
        // the sigmaEqAngleAxial = 2·sigmaEqAngle doubling consistent along the continuation path.
        sigmaEqAngleAxial: annealValue(
          cfg.bonuses.coincidence.sigmaEqAngleAxial,
          g.sigmaEqAngleAxialStart,
          k,
          a.tau,
        ),
      },
    },
  };
}
