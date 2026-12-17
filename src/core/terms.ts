// src/core/terms.ts
//
// The score's TERMS as one flat, signed list: each data relation's aggregate, each bonus and each
// penalty, signed as it enters the total (penalties negative). The list sums EXACTLY to
// Breakdown.total — pinned by tests — so every consumer that explains a score term by term (the
// Sandbox comparison, the census separation report) explains the real number, never a lookalike.
// Plain names follow the Scoring panel's vocabulary (src/scoringOptions.ts).

import type { Breakdown } from './score';
import type { LinearWeights, RawTerms } from './systems/scoreDb';

export interface Term {
  /** Stable key: 'rel:sales', 'bonus:coincidence', 'pen:offPageInk', … */
  key: string;
  label: string;
  /** Signed contribution to the total. */
  value: number;
}

const RELATION_LABEL: Record<string, string> = {
  sales: 'Values read',
  order: 'Label order read',
};

const PENALTY_LABEL: Record<string, string> = {
  spuriousness: 'Meaningless-variation penalty',
  offPageInk: 'Off-page penalty',
  frozenDof: 'Uneven-baseline penalty',
  economy: 'Economy penalty',
};

/** Every term of `bd.total`, in display order (relations, bonuses, penalties). Zero-weight bonus
 *  terms appear with value 0; callers decide whether to hide them. */
export function termsOf(bd: Breakdown): Term[] {
  const out: Term[] = [];
  for (const rel of bd.relations) {
    out.push({ key: `rel:${rel.key}`, label: RELATION_LABEL[rel.key] ?? rel.key, value: rel.aggregated });
  }
  out.push({ key: 'bonus:coincidence', label: BONUS_LABEL.coincidence!, value: bd.bonuses.coincidence });
  out.push({ key: 'bonus:inkedFraction', label: BONUS_LABEL.inkedFraction!, value: bd.bonuses.inkedFraction?.total ?? 0 });
  for (const p of bd.penalties) {
    out.push({ key: `pen:${p.name}`, label: PENALTY_LABEL[p.name] ?? p.name, value: -p.weighted });
  }
  return out;
}

const BONUS_LABEL: Record<string, string> = {
  coincidence: 'Agreement bonus',
  inkedFraction: 'Visible-ruler bonus',
};

/** The same terms, from a score-database cell (unweighted raw terms) under linear weights `w`:
 *  equal, key for key, to termsOf of the breakdown scored under those weights (pinned by tests),
 *  so a report built from stored scores explains the same number a fresh score would. */
export function termsOfRaw(t: RawTerms, w: LinearWeights): Term[] {
  const out: Term[] = [];
  for (const key of Object.keys(t.rel)) out.push({ key: `rel:${key}`, label: RELATION_LABEL[key] ?? key, value: t.rel[key]! });
  for (const key of Object.keys(t.raw)) {
    const [kind, name] = key.split(':') as [string, string];
    const v = (w[key] ?? 0) * t.raw[key]!;
    if (kind === 'bonus') out.push({ key, label: BONUS_LABEL[name] ?? name, value: v });
    else out.push({ key, label: PENALTY_LABEL[name] ?? name, value: -v });
  }
  return out;
}
