// src/weightSets.ts
//
// WEIGHT SETS (user request 2026-12-05: "globally select various weight sets that have been
// learned for various ends"). A weight set is a NAMED set of scoring values — exactly what a
// scoring preset is — so there is one concept, not two: the built-in presets (Default, Neutral) are
// weight sets that ship with the app; the user can save the current setup as a new one, and a
// learning procedure (e.g. a weight sweep for "bars win reliably") can add one with origin
// 'learned'. Selecting a set applies it globally (the Scoring panel is shared by every tab); the
// Systems tab ranks the systems under every set side by side, from the score database.

import {
  SCORING_OPTIONS,
  SCORING_PRESETS,
  completeValues,
  differingActive,
  optionById,
  type OptionValue,
  type ScoringPreset,
  type ScoringValues,
} from './scoringOptions';
import type { LinearWeights } from './core/systems/scoreDb';
import type { Bounds } from './core/systems/sweep';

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

// ── learning a weight set (core/systems/sweep.ts) ─────────────────────────────────────────────

/** A linear weight a weight set can express: its database key, the switch + strength options that
 *  own it, and the strength's range. (A registered weight with no option, like economy, can't be
 *  saved in a set, so it is never learned.) */
export interface LearnableWeight {
  key: string;
  label: string;
  toggleId: string;
  strengthId: string;
  max: number;
  min: number;
  step: number;
}

const pathOfKey = (k: string): string => (k.startsWith('bonus:') ? `bonuses.${k.slice(6)}.weight` : `penalties.${k.slice(4)}`);

export function learnableWeights(keys: readonly string[]): LearnableWeight[] {
  const out: LearnableWeight[] = [];
  for (const key of keys) {
    const strength = SCORING_OPTIONS.find((o) => o.configPath === pathOfKey(key) && o.kind.type === 'number' && o.id.endsWith('Strength'));
    const toggle = strength && optionById(strength.id.slice(0, -'Strength'.length));
    if (!strength || !toggle || strength.kind.type !== 'number') continue;
    out.push({ key, label: toggle.label, toggleId: toggle.id, strengthId: strength.id, max: strength.kind.max, min: strength.kind.min, step: strength.kind.step });
  }
  return out;
}

/** The bounds learning searches: off (0) up to each strength's maximum. */
export const boundsOf = (ls: readonly LearnableWeight[]): Bounds => Object.fromEntries(ls.map((l) => [l.key, [0, l.max] as const]));

/** Snap learned weights to what the panel can hold: below half a step is OFF, else the nearest
 *  step within [min, max]. */
export function representable(w: LinearWeights, ls: readonly LearnableWeight[]): LinearWeights {
  const out: LinearWeights = { ...w };
  for (const l of ls) {
    const v = w[l.key] ?? 0;
    out[l.key] = v < l.min / 2 ? 0 : Math.min(l.max, Math.max(l.min, Math.round(v / l.step) * l.step));
  }
  return out;
}

/** `values` with the learned weights written into their switches and strengths. */
export function valuesWithWeights(values: ScoringValues, w: LinearWeights, ls: readonly LearnableWeight[]): ScoringValues {
  const out: Record<string, OptionValue> = { ...values };
  for (const l of ls) {
    const v = w[l.key] ?? 0;
    out[l.toggleId] = v > 0;
    if (v > 0) out[l.strengthId] = v;
  }
  return completeValues(out);
}
