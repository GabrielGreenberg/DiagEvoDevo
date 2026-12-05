// src/weightSets.ts
//
// WEIGHT SETS (user request 2026-12-05: "globally select various weight sets that have been
// learned for various ends"). A weight set is a NAMED set of scoring values — exactly what a
// scoring preset is — so there is one concept, not two: the built-in presets (Default, Neutral) are
// weight sets that ship with the app; the user can save the current setup as a new one, and a
// learning procedure (e.g. a weight sweep for "bars win reliably") can add one with origin
// 'learned'. Selecting a set applies it globally (the Scoring panel is shared by every tab); the
// Systems tab ranks the systems under every set side by side, from the score database.

import { SCORING_PRESETS, completeValues, differingActive, type ScoringPreset, type ScoringValues } from './scoringOptions';

export type WeightSetOrigin = 'builtin' | 'saved' | 'learned';

export interface WeightSet extends ScoringPreset {
  readonly origin: WeightSetOrigin;
  readonly createdAt: number;
}

export const BUILTIN_WEIGHT_SETS: readonly WeightSet[] = SCORING_PRESETS.map((p) => ({ ...p, origin: 'builtin', createdAt: 0 }));

/** The first set whose active values match `v` exactly (built-ins first), or null ("custom"). */
export function weightSetMatching(v: ScoringValues, sets: readonly WeightSet[]): WeightSet | null {
  return sets.find((s) => differingActive(v, s.values).length === 0) ?? null;
}

/** A new set from the current values. Ids are unique even for equal names and times. */
export function makeWeightSet(label: string, values: ScoringValues, origin: Exclude<WeightSetOrigin, 'builtin'> = 'saved', help = '', now = Date.now()): WeightSet {
  const name = label.trim() || 'My weights';
  return {
    id: `${origin}-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    label: name,
    help: help || (origin === 'learned' ? 'A weight set found by a learning run.' : 'A weight set you saved.'),
    values: completeValues(values),
    origin,
    createdAt: now,
  };
}
