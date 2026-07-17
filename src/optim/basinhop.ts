// src/optim/basinhop.ts
//
// W2 basin hopping (Li & Scheraga 1987; Wales & Doye 1997) — the canonical global method for
// landscapes whose basins are indexed by discrete structure over continuous coordinates, which
// is exactly what the W1 certification measured here (orderings + sign patterns; barriers
// 0.27–0.49 between quenched endpoints and the quenched golden). The chain:
//
//   x ← quench(x₀)
//   repeat: propose x' = move(x); xq ← quench(x'); accept by Metropolis on QUENCHED scores
//
// Three deliberate differences from the session's evolve layer (each one is a W1 finding):
//   • QUENCH, never re-melt — proposals are polished at the FINAL objective (L-BFGS with
//     stationarity stopping), not re-annealed from tStart; the mutant-restart re-melt erased
//     the parent's structure and made "exploit" restarts fresh restarts in disguise.
//   • STRUCTURED small moves (moves.ts), not an isotropic 48-coordinate blast.
//   • A Metropolis CHAIN over basins (temperature tHop on quenched-score differences), not a
//     greedy always-mutate-the-best rule — the standard guard against the chain wedging in the
//     first good basin.
//
// Honest caveat, documented where it bites (see accept step): the objective's inflation
// asymptote (PROGRESS 2026-07-13) means quenched scores carry a scale-progress component, so
// per-hop quench budgets are EQUAL by construction (same maxIter for every proposal) to keep
// Metropolis comparisons like-for-like. The principled fix is W3's finite-page reader-model
// term, which is a SCORING decision and is not patched here (Principle I).
//
// The core is generic over (scoreFn, gradFn, moves) so its chain semantics are testable on
// analytic multimodal objectives; bindBasinHop supplies the real-objective figure binding.

import { config, type Config } from '../config';
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { uniform, type Rng } from '../core/rng';
import { scoreGradFn, scoreSmoothFn, type GradFn, type ScoreFn } from './diagnose';
import { initLbfgs, lbfgsIterate, type LbfgsOptions, type LbfgsState } from './lbfgs';
import { chooseMove, figureMoves, type Move } from './moves';

export interface BasinHopOptions {
  hops?: number;
  tHop?: number; // Metropolis temperature on quenched-score differences (0 ⇒ greedy)
  quench?: LbfgsOptions; // per-proposal polish budget — EQUAL for every hop by construction
}

export interface HopRecord {
  hop: number;
  move: string;
  quenchedScore: number;
  accepted: boolean;
  bestSoFar: number;
}

export interface BasinHopResult {
  /** Best quenched point seen anywhere in the chain (not necessarily the final state). */
  bestX: Float64Array;
  bestScore: number;
  /** Final chain state (the Metropolis walker's position). */
  x: Float64Array;
  score: number;
  accepts: number;
  records: HopRecord[];
  /** Total L-BFGS iterations spent across all quenches (the honest cost metric). */
  quenchIters: number;
}

/** One completed hop, as reported by Chain.stepIteration. */
export interface HopEvent {
  record: HopRecord;
  /** True while the completed quench was the chain's FIRST (adopting x0's basin — not a hop). */
  initial: boolean;
  quenchConverged: boolean;
  quenchIters: number;
  quenchedX: Float64Array;
  quenchedScore: number;
}

/**
 * The INCREMENTAL basin-hopping chain (W2-GUI, 2026-07-13): one L-BFGS iteration per
 * stepIteration() call, so the GUI can drive a chain from requestAnimationFrame while the
 * headless basinHop() below drains it in a loop — ONE implementation, two drivers. The rng
 * consumption order is exactly the old closed-loop basinHop's, so seeded runs reproduce.
 */
export class Chain {
  /** Live-adjustable per-quench iteration cap (the GUI's maxSteps control in hop mode). */
  quenchMaxIter: number;
  /** Live-adjustable stationarity tolerance for quench convergence (GUI plateau-eps control). */
  gradTol: number;

  private readonly scoreFn: ScoreFn;
  private readonly gradFn: GradFn;
  private readonly moves: { move: Move; weight: number }[];
  private readonly rng: Rng;
  private readonly hops: number;
  private readonly tHop: number;
  private readonly quenchOpts: LbfgsOptions;

  private lb: LbfgsState;
  private moveName = 'init';
  private firstQuench = true;
  private hop = 0; // completed hops
  private done_ = false;

  x: Float64Array; // the chain's accepted state (valid after the first quench completes)
  score = -Infinity;
  bestX: Float64Array;
  bestScore = -Infinity;
  accepts = 0;
  quenchIters = 0;
  readonly records: HopRecord[] = [];

  constructor(
    scoreFn: ScoreFn,
    gradFn: GradFn,
    x0: Float64Array,
    moves: { move: Move; weight: number }[],
    rng: Rng,
    opts: BasinHopOptions = {},
  ) {
    const o = config.basinhop;
    this.scoreFn = scoreFn;
    this.gradFn = gradFn;
    this.moves = moves;
    this.rng = rng;
    this.hops = opts.hops ?? o.hops;
    this.tHop = opts.tHop ?? o.tHop;
    this.quenchOpts = { ...opts.quench };
    this.quenchMaxIter = opts.quench?.maxIter ?? o.quenchMaxIter;
    this.gradTol = opts.quench?.gradTol ?? config.diagnose.gradTol;
    this.lb = initLbfgs(scoreFn, gradFn, x0);
    this.x = this.lb.x;
    this.bestX = this.lb.x;
  }

  get done(): boolean {
    return this.done_;
  }

  /** The figure of the quench currently in progress (the GUI's live view of this chain). */
  get currentX(): Float64Array {
    return this.lb.x;
  }

  /** Iterations of the quench currently in progress. */
  get currentQuenchIters(): number {
    return this.lb.iters;
  }

  /** The move that produced the proposal currently being quenched ('init' for the first). */
  get currentMove(): string {
    return this.moveName;
  }

  /** Advance the current quench by ONE L-BFGS iteration; when the quench finishes, run the
   *  Metropolis step and start the next proposal. Returns the HopEvent on quench completion. */
  stepIteration(): HopEvent | null {
    if (this.done_) return null;
    const opts: LbfgsOptions = { ...this.quenchOpts, gradTol: this.gradTol };
    const outcome =
      this.lb.iters >= this.quenchMaxIter ? 'capped' : lbfgsIterate(this.lb, this.scoreFn, this.gradFn, opts);
    if (outcome === 'advanced' && this.lb.iters < this.quenchMaxIter) return null;

    // Quench finished ('converged', 'stalled', or capped): close out the hop.
    const q = { x: this.lb.x, score: this.lb.fx, iters: this.lb.iters, converged: outcome === 'converged' };
    this.quenchIters += q.iters;
    let record: HopRecord;
    if (this.firstQuench) {
      // Adopting the start point's basin — not a Metropolis hop.
      this.x = q.x;
      this.score = q.score;
      record = { hop: 0, move: 'init', quenchedScore: q.score, accepted: true, bestSoFar: q.score };
    } else {
      this.hop += 1;
      const delta = q.score - this.score;
      // Metropolis on quenched scores: uphill always, downhill with probability e^{Δ/tHop}.
      const accepted =
        delta >= 0 || (this.tHop > 0 && uniform(this.rng, 0, 1) < Math.exp(delta / this.tHop));
      if (accepted) {
        this.x = q.x;
        this.score = q.score;
        this.accepts += 1;
      }
      record = {
        hop: this.hop,
        move: this.moveName,
        quenchedScore: q.score,
        accepted,
        bestSoFar: Math.max(this.bestScore, q.score),
      };
      this.records.push(record);
    }
    if (q.score > this.bestScore) {
      this.bestScore = q.score;
      this.bestX = q.x;
    }
    const wasFirst = this.firstQuench;
    this.firstQuench = false;

    if (this.hop >= this.hops) {
      this.done_ = true;
    } else {
      const move = chooseMove(this.moves, this.rng);
      this.moveName = move.name;
      this.lb = initLbfgs(this.scoreFn, this.gradFn, move.apply(this.x, this.rng));
    }
    return {
      record,
      initial: wasFirst,
      quenchConverged: q.converged,
      quenchIters: q.iters,
      quenchedX: q.x,
      quenchedScore: q.score,
    };
  }
}

/**
 * Generic basin-hopping ascent: drain a Chain to completion. `moves` are weighted proposal
 * generators; `rng` drives both move selection and Metropolis acceptance (fully reproducible
 * from the seed).
 */
export function basinHop(
  scoreFn: ScoreFn,
  gradFn: GradFn,
  x0: Float64Array,
  moves: { move: Move; weight: number }[],
  rng: Rng,
  opts: BasinHopOptions = {},
): BasinHopResult {
  const o = config.basinhop;
  const chain = new Chain(scoreFn, gradFn, x0, moves, rng, {
    ...opts,
    quench: { maxIter: o.quenchMaxIter, ...opts.quench },
  });
  while (!chain.done) chain.stepIteration();
  return {
    bestX: chain.bestX,
    bestScore: chain.bestScore,
    x: chain.x,
    score: chain.score,
    accepts: chain.accepts,
    records: chain.records,
    quenchIters: chain.quenchIters,
  };
}

/** The real-objective binding: smooth score + exact autograd gradient + configured figure moves. */
export function basinHopFigure(
  x0: Figure,
  data: DataSet,
  rng: Rng,
  cfg: Config = config,
  opts: BasinHopOptions = {},
): BasinHopResult {
  return basinHop(scoreSmoothFn(data, cfg), scoreGradFn(data, cfg), x0, figureMoves(cfg), rng, opts);
}
