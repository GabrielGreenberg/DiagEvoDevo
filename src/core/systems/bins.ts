// src/core/systems/bins.ts
//
// RANK BINS (Gabriel 2026-12-16: "bin the results using statistical reasoning … about which ones
// we can safely say are better. then rank by bin"). Systems are scored on the same datasets, so a
// comparison is PAIRED: the per-dataset difference cancels how hard each dataset is.
//
// Leader binning: take the best remaining system by mean (the leader). Test, for every other
// remaining system X, H0: mean(leader − X) ≤ margin against H1: the leader is better by more than
// margin (one-sided paired t-test over their common datasets). Correct the family of tests by Holm
// at level alpha (config systems.database.bins), so the chance of wrongly calling ANY system in
// that round worse is at most alpha. Bin k = the leader plus every X not shown worse. Remove it and
// repeat. Within a bin no member is shown worse than its leader; members of bin k+1 are each shown
// worse than leader k (not necessarily than every member of bin k — bins chain from their leaders).

import { holmReject, pairedOneSidedP } from '../stats';

export interface BinOptions {
  alpha: number;
  correction: 'holm' | 'none';
  margin: number;
}

/** Bin numbers (1-based) for `ids`, given each system's per-dataset totals. `ids` must be sorted
 *  best mean first (the leader of each round is the first remaining). */
export function leaderBins(ids: readonly string[], totals: ReadonlyMap<string, ReadonlyMap<number, number>>, opts: BinOptions): Map<string, number> {
  const out = new Map<string, number>();
  let left = [...ids];
  let bin = 0;
  while (left.length) {
    bin++;
    const leader = left[0]!;
    const a = totals.get(leader)!;
    const rest = left.slice(1);
    const ps = rest.map((id) => {
      const b = totals.get(id)!;
      const d: number[] = [];
      for (const [seed, x] of a) {
        const y = b.get(seed);
        if (y !== undefined) d.push(x - y);
      }
      return pairedOneSidedP(d, opts.margin);
    });
    const worse = opts.correction === 'holm' ? holmReject(ps, opts.alpha) : ps.map((p) => p <= opts.alpha);
    out.set(leader, bin);
    const next: string[] = [];
    rest.forEach((id, i) => (worse[i] ? next.push(id) : out.set(id, bin)));
    left = next;
  }
  return out;
}
