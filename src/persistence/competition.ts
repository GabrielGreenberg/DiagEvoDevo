// src/persistence/competition.ts
//
// The Competition tab's kept grid, persisted to localStorage so a long competition survives a
// reload. ONE competition is stored at a time, stamped with what makes its scores comparable: the
// dataset seed and a signature of the scoring setup. Entries are tiny (48 numbers + metadata), so
// even a large keep-N fits comfortably. Garbage or a foreign shape loads as null (fresh start).

import { storage } from './storage';
import type { CompetitionEntry } from '../optim/competition';

const KEY = 'diagram-evolver:competition';

export interface CompetitionRecord {
  dataSeed: number;
  /** Signature of the scoring setup the entries were scored under (see competitionSignature). */
  signature: string;
  keep: number;
  /** Next figure seed to hand out (so a resumed competition never repeats a competitor). */
  nextSeed: number;
  /** Competitors finished so far (kept or not). */
  finished: number;
  entries: CompetitionEntry[];
}

function isEntry(x: unknown): x is CompetitionEntry {
  const e = x as CompetitionEntry;
  return (
    !!e &&
    Number.isFinite(e.figureSeed) &&
    Number.isFinite(e.dataSeed) &&
    Number.isFinite(e.total) &&
    Number.isFinite(e.steps) &&
    Array.isArray(e.figure) &&
    e.figure.length === 48 &&
    e.figure.every((v) => Number.isFinite(v))
  );
}

export function loadCompetition(): CompetitionRecord | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? 'null') as Partial<CompetitionRecord> | null;
    if (
      !raw ||
      !Number.isFinite(raw.dataSeed) ||
      typeof raw.signature !== 'string' ||
      !Number.isFinite(raw.keep) ||
      !Number.isFinite(raw.nextSeed) ||
      !Number.isFinite(raw.finished) ||
      !Array.isArray(raw.entries)
    )
      return null;
    return { ...(raw as CompetitionRecord), entries: raw.entries.filter(isEntry) };
  } catch {
    return null;
  }
}

export function saveCompetition(r: CompetitionRecord): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(r));
  } catch {
    // quota or private mode: the grid still works for this page load
  }
}

export function clearCompetition(): void {
  storage()?.removeItem(KEY);
}
