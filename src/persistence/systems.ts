// src/persistence/systems.ts
//
// The user's saved representational systems (definitions made with "Add to Systems" from the
// Sandbox, Competition or Evolve tab), persisted to localStorage. A definition is small: its source
// figure (48 numbers), its data seed and its parts. Malformed entries are dropped on load; garbage
// loads as an empty library.

import { storage } from './storage';
import type { SystemDefinition } from '../core/systems/define';

const KEY = 'diagram-evolver:systems';

const finite = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);
const strs = (x: unknown): boolean => Array.isArray(x) && x.every((s) => typeof s === 'string');

function isScale(x: unknown): boolean {
  const s = x as { slope: unknown; intercept: unknown; lo: unknown; hi: unknown; levels?: unknown };
  return (
    !!s &&
    finite(s.slope) &&
    finite(s.intercept) &&
    finite(s.lo) &&
    finite(s.hi) &&
    (s.levels === undefined || (Array.isArray(s.levels) && s.levels.every(finite)))
  );
}

export function isDefinition(x: unknown): x is SystemDefinition {
  const d = x as SystemDefinition;
  if (!d || typeof d.id !== 'string' || typeof d.name !== 'string' || typeof d.note !== 'string') return false;
  if (!Array.isArray(d.figure) || d.figure.length !== 48 || !d.figure.every(finite)) return false;
  if (!finite(d.dataSeed) || !finite(d.createdAt) || !d.parts) return false;
  const p = d.parts;
  return (
    Array.isArray(p.correspondences) &&
    p.correspondences.every(
      (k) =>
        (k.relation === 'sales' || k.relation === 'order') &&
        strs(k.readings) &&
        k.readings.length > 0 &&
        (k.strength === 'ord' || k.strength === 'int' || k.strength === 'ratio') &&
        (k.direction === 1 || k.direction === -1) &&
        finite(k.quality) &&
        isScale(k.scale),
    ) &&
    Array.isArray(p.constants) &&
    p.constants.every((k) => strs(k.readings) && (k.value === undefined || finite(k.value))) &&
    strs(p.free) &&
    strs(p.entailed)
  );
}

export function loadUserSystems(): SystemDefinition[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter(isDefinition) : [];
  } catch {
    return [];
  }
}

export function saveUserSystems(defs: readonly SystemDefinition[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify(defs));
  } catch {
    /* quota or privacy mode: the library just isn't persisted */
  }
}
