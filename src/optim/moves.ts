// src/optim/moves.ts
//
// W2 structured move library (optimizer plan 2026-07-12; CONCEPT §9's "evolution handles global
// structure and discrete choices", made concrete). The W1 certification showed the landscape's
// basins are indexed by DISCRETE structure that gradient flow can never change:
//
//   • ORDERINGS (12! of them): which segment occupies which position along the order carrier.
//     The ordinal term vetoes inversions but cannot pull through them — two segments must cross,
//     and the crossing is a score barrier. Generator: SWAP the full parameter blocks of two
//     segments.
//   • SIGN PATTERNS ({±1}¹² per encoding family): the v2 rungs are direction-symmetric but the
//     ratio rung's coherence demands a GLOBALLY coherent sign, so per-item direction errors are
//     locked-in local basins (the floating-fold episode, PROGRESS 2026-07-12, is the existence
//     proof: bars below the baseline cannot flip up by descent — the path passes through a
//     collapsed, illegible segment). Generator: FLIP a segment's displacement about its start
//     (end ↦ 2·start − end), the point reflection that negates the displacement while keeping
//     the base anchored.
//   • Residual continuous misplacement within a basin. Generator: KICK a few segments hard
//     (structured, non-isotropic — the all-48-coordinate Gaussian of evolve.mutateFigure at
//     σ=20pu is a near-restart, not a local move; basin-hopping practice wants perturbations
//     tuned to escape one basin wall, not erase the figure).
//
// Every move is a pure function (Figure, Rng) → new Figure; randomness flows through the seeded
// Rng for reproducibility. The generic hop chain (basinhop.ts) is move-agnostic: it takes Move[].

import { N_ITEMS, config, type Config } from '../config';
import type { Figure } from '../core/figure';
import { cloneFigure, segBase } from '../core/figure';
import { gaussian, uniform, type Rng } from '../core/rng';

export interface Move {
  name: string;
  apply: (x: Figure, rng: Rng) => Figure;
}

/** Uniform integer in [0, n) from the seeded stream. */
const pick = (rng: Rng, n: number): number => Math.min(n - 1, Math.floor(uniform(rng, 0, n)));

/** SWAP: exchange the full 4-parameter blocks of two distinct segments — the ordering-basin
 *  generator (analogous to particle-exchange moves in multi-species cluster basin hopping). */
export function swapSegments(f: Figure, i: number, j: number): Figure {
  const out = cloneFigure(f);
  const a = segBase(i);
  const b = segBase(j);
  for (let k = 0; k < 4; k++) {
    const t = out[a + k]!;
    out[a + k] = out[b + k]!;
    out[b + k] = t;
  }
  return out;
}

/** FLIP: point-reflect segment i's end about its start (end ↦ 2·start − end): negates the
 *  displacement (the sign-pattern generator) while keeping the base anchored. Involution. */
export function flipSegment(f: Figure, i: number): Figure {
  const out = cloneFigure(f);
  const b = segBase(i);
  out[b + 2] = 2 * out[b]! - out[b + 2]!;
  out[b + 3] = 2 * out[b + 1]! - out[b + 3]!;
  return out;
}

/** KICK: add N(0, σ) to every coordinate of `count` distinct random segments (others untouched). */
export function kickSegments(f: Figure, count: number, sigma: number, rng: Rng): Figure {
  const out = cloneFigure(f);
  const chosen = new Set<number>();
  while (chosen.size < Math.min(count, N_ITEMS)) chosen.add(pick(rng, N_ITEMS));
  for (const i of chosen) {
    const b = segBase(i);
    for (let k = 0; k < 4; k++) out[b + k] = out[b + k]! + gaussian(rng, 0, sigma);
  }
  return out;
}

/** The configured figure move set with selection weights (config.basinhop.moves). */
export function figureMoves(cfg: Config = config): { move: Move; weight: number }[] {
  const m = cfg.basinhop.moves;
  return [
    {
      weight: m.kick.weight,
      move: {
        name: 'kick',
        apply: (x, rng) => kickSegments(x, m.kick.segments, m.kick.sigma, rng),
      },
    },
    {
      weight: m.swap.weight,
      move: {
        name: 'swap',
        apply: (x, rng) => {
          const i = pick(rng, N_ITEMS);
          let j = pick(rng, N_ITEMS - 1);
          if (j >= i) j += 1;
          return swapSegments(x, i, j);
        },
      },
    },
    {
      weight: m.flip.weight,
      move: {
        name: 'flip',
        apply: (x, rng) => {
          let out = x;
          const chosen = new Set<number>();
          while (chosen.size < Math.min(m.flip.segments, N_ITEMS)) chosen.add(pick(rng, N_ITEMS));
          for (const i of chosen) out = flipSegment(out, i);
          return out;
        },
      },
    },
  ];
}

/** Weighted move selection from the seeded stream. */
export function chooseMove(moves: { move: Move; weight: number }[], rng: Rng): Move {
  let total = 0;
  for (const m of moves) total += Math.max(0, m.weight);
  let r = uniform(rng, 0, total);
  for (const m of moves) {
    r -= Math.max(0, m.weight);
    if (r <= 0) return m.move;
  }
  return moves[moves.length - 1]!.move;
}
