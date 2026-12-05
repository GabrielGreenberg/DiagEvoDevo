// src/persistence/weightSets.ts — the user's saved and learned weight sets (src/weightSets.ts).
// Malformed entries are dropped on load; garbage loads as an empty list.

import { storage } from './storage';
import type { WeightSet } from '../weightSets';

const KEY = 'diagram-evolver:weightsets';

function isSet(x: unknown): x is WeightSet {
  const w = x as WeightSet;
  return (
    !!w &&
    typeof w.id === 'string' &&
    typeof w.label === 'string' &&
    typeof w.help === 'string' &&
    (w.origin === 'saved' || w.origin === 'learned') &&
    typeof w.createdAt === 'number' &&
    !!w.values &&
    typeof w.values === 'object' &&
    Object.values(w.values).every((v) => typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))
  );
}

export function loadWeightSets(): WeightSet[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter(isSet) : [];
  } catch {
    return [];
  }
}

export function saveWeightSets(sets: readonly WeightSet[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify(sets.filter((w) => w.origin !== 'builtin')));
  } catch {
    /* quota / privacy mode: not persisted */
  }
}
