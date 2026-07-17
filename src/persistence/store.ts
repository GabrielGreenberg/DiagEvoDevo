// src/persistence/store.ts
//
// Save/load a Result to localStorage as JSON. A saved Result is reproducible from its seeds + config
// snapshot (CONCEPT.md / ARCHITECTURE.md persistence spec); we also store the final figure so a load
// can display it without re-running. Typed arrays are serialized as plain number[] (JSON has no
// Float64Array). Load honors the STORED config snapshot, not live config.

import type { SessionResult } from '../optim/session';
import type { Breakdown } from '../core/score';
import type { Config } from '../config';
import { storage } from './storage';

const KEY = 'diagram-evolver:results';

export interface SerializedResult {
  figureSeed: number;
  dataSeed: number;
  figure: number[];
  data: { labels: string[]; values: number[]; seed: number };
  topCarriers: Record<string, string>;
  score: Breakdown;
  converged: boolean;
  convergedByCap: boolean;
  steps: number;
  configSnapshot: Config;
  savedAtStep: number;
}

export function serialize(r: SessionResult): SerializedResult {
  return {
    figureSeed: r.figureSeed,
    dataSeed: r.dataSeed,
    figure: Array.from(r.figure),
    data: { labels: [...r.data.labels], values: Array.from(r.data.values), seed: r.data.seed },
    topCarriers: r.topCarriers,
    score: r.score,
    converged: r.converged,
    convergedByCap: r.convergedByCap,
    steps: r.steps,
    configSnapshot: r.configSnapshot,
    savedAtStep: r.steps,
  };
}

export function deserialize(s: SerializedResult): SessionResult {
  return {
    figureSeed: s.figureSeed,
    dataSeed: s.dataSeed,
    figure: Float64Array.from(s.figure),
    data: { labels: s.data.labels, values: Float64Array.from(s.data.values), seed: s.data.seed },
    topCarriers: s.topCarriers,
    score: s.score,
    converged: s.converged,
    convergedByCap: s.convergedByCap,
    steps: s.steps,
    configSnapshot: s.configSnapshot,
  };
}

export function listSerialized(): SerializedResult[] {
  const s = storage();
  if (!s) return [];
  const raw = s.getItem(KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as SerializedResult[];
  } catch {
    return [];
  }
}

/** Persist a result; returns the new list length. */
export function saveResult(r: SessionResult): number {
  const s = storage();
  const list = listSerialized();
  list.push(serialize(r));
  if (s) s.setItem(KEY, JSON.stringify(list));
  return list.length;
}

export function loadLatest(): SessionResult | null {
  const list = listSerialized();
  const last = list[list.length - 1];
  return last ? deserialize(last) : null;
}

/** What a "Load file…" import contained (GUI-reproducibility, 2026-07-13): either a full saved
 *  memo (self-describing: scored under its own configSnapshot) or a BARE FIGURE — 48 numbers,
 *  e.g. a headless workflow's champion (scratch/headline_champion.json) — which the app scores
 *  under the LIVE session objective, exactly like the reference cell. */
export type ParsedImport =
  | { kind: 'memo'; result: SessionResult }
  | { kind: 'figure'; figure: Float64Array };

/** Parse an imported JSON file. Accepts a serialized memo, `{ figure: number[48], … }`, or a raw
 *  `number[48]` array; returns null for anything else (wrong length, non-finite entries, junk). */
export function parseImport(text: string): ParsedImport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const asFigure = (xs: unknown): Float64Array | null =>
    Array.isArray(xs) && xs.length === 48 && xs.every((x) => typeof x === 'number' && Number.isFinite(x))
      ? Float64Array.from(xs as number[])
      : null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    if (asFigure(o.figure) && o.score && o.configSnapshot && o.data) {
      return { kind: 'memo', result: deserialize(raw as SerializedResult) };
    }
    const fig = asFigure(o.figure);
    if (fig) return { kind: 'figure', figure: fig };
    return null;
  }
  const fig = asFigure(raw);
  return fig ? { kind: 'figure', figure: fig } : null;
}

export function clearResults(): void {
  storage()?.removeItem(KEY);
}
