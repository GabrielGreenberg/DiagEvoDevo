// src/core/gallery/gallery.ts
//
// THE COUNTEREXAMPLE GALLERY (design doc §"Counterexample gallery"; thread 2026-12-05: "if I thought
// I'd found a counter example to the theory, that would show up as similar ranked to the bar chart,
// but intuitively worse — some additional parameter has to be considered").
//
// An entry is a figure on its dataset plus an INTUITIVE CLAIM about how it should rank against a
// reference system (the bar chart by default):
//   • 'below'   — the reference should beat it ("bars should beat this");
//   • 'atLeast' — it should rank at least as high as the reference;
//   • 'same'    — it should score about the same (within systems.gallery.sameTolerance).
//
// evaluateEntry scores both under a setup and says whether the claim holds. When it doesn't, the
// diagnosis is EXACT for the linear weights (the score database's affine structure, sweep.ts): if
// some setting of the bonus and penalty weights inside their ranges makes the claim hold, the
// smallest such change is a TUNING answer; if none does, no reweighting of the existing terms can
// express the intuition — a MISSING TERM (or a structural option), the case the theory has to explain.
//
// The repo's gallery (entries.json) is versioned with the code, and gallery.test.ts runs every claim
// on `npm run check`: a claim marked 'holds' that breaks fails the build; a 'known-violation' is
// reported without failing (an open theory gap), and is flagged if it starts to hold.

import type { Config } from '../../config';
import { seedToDataSet } from '../data';
import type { Figure } from '../figure';
import { getSystem } from '../systems/builtins';
import { emptyDb, linearWeights, rawTermsFor, recombine, structuralSignature, type LinearWeights } from '../systems/scoreDb';
import { learnWeights, marginOf, marginRows, type Bounds, type MarginRow } from '../systems/sweep';

export type ClaimKind = 'below' | 'atLeast' | 'same';
export type ExpectedStatus = 'holds' | 'known-violation';

export interface GalleryEntry {
  id: string;
  name: string;
  /** Why, in the claimant's words. */
  note: string;
  figure: number[];
  dataSeed: number;
  claim: ClaimKind;
  /** The built-in system it is compared with (default 'bars'). */
  reference: string;
  /** What the claim does under the Default scoring when recorded (repo entries are tested on it). */
  status: ExpectedStatus;
  createdAt: number;
}

export type Diagnosis =
  | { kind: 'holds' }
  /** The smallest change to the bonus/penalty weights (in their ranges) under which it holds. */
  | { kind: 'tuning'; weights: LinearWeights }
  /** No setting of those weights in their ranges makes it hold. */
  | { kind: 'missing-term' }
  /** Not diagnosed (no weight bounds given). */
  | { kind: 'unknown' };

export interface Verdict {
  total: number;
  refTotal: number;
  /** entry − reference. */
  gap: number;
  holds: boolean;
  diagnosis: Diagnosis;
}

export const CLAIM_TEXT: Record<ClaimKind, (ref: string) => string> = {
  below: (ref) => `${ref} should beat this`,
  atLeast: (ref) => `this should rank at least as high as ${ref}`,
  same: (ref) => `this should score about the same as ${ref}`,
};

/** The claim's constraints on g = entry − reference, as "c + s·g ≥ 0" pairs (s = ±1). */
function sides(claim: ClaimKind, tol: number, margin: number): { s: 1 | -1; c: number }[] {
  if (claim === 'below') return [{ s: -1, c: -margin }]; // ref − entry ≥ margin
  if (claim === 'atLeast') return [{ s: 1, c: 0 }]; // entry − ref ≥ 0
  return [
    { s: 1, c: tol },
    { s: -1, c: tol },
  ]; // |entry − ref| ≤ tol
}

/** Does the claim hold at this gap? Gaps within `noise` of a boundary count as ties (a tie fails
 *  'below', which is strict, and passes 'atLeast' and 'same'). */
export function claimHolds(claim: ClaimKind, gap: number, cfg: Config): boolean {
  const { sameTolerance, noise } = cfg.systems.gallery;
  if (claim === 'below') return gap < -noise;
  return sides(claim, sameTolerance, 0).every(({ s, c }) => c + s * gap >= -noise);
}

/**
 * Score an entry and its reference under cfg on the entry's dataset; with `bounds` (the learnable
 * weights' ranges), diagnose a violated claim as tuning or a missing term.
 */
export function evaluateEntry(e: GalleryEntry, cfg: Config, bounds?: Bounds): Verdict {
  const data = seedToDataSet(e.dataSeed, cfg);
  const ref = getSystem(e.reference) ?? getSystem('bars')!;
  const fig: Figure = Float64Array.from(e.figure);
  const refFig = ref.realize(data, cfg);
  const rawE = rawTermsFor(fig, data, cfg);
  const rawR = rawTermsFor(refFig, data, cfg);
  const w = linearWeights(cfg);
  const total = recombine(rawE, w);
  const refTotal = recombine(rawR, w);
  const gap = total - refTotal;
  const holds = claimHolds(e.claim, gap, cfg);
  if (holds) return { total, refTotal, gap, holds, diagnosis: { kind: 'holds' } };
  if (!bounds) return { total, refTotal, gap, holds, diagnosis: { kind: 'unknown' } };
  // g(w) = entry − reference is affine in the linear weights: one margin row of the database
  const db = emptyDb();
  const sig = structuralSignature(cfg);
  db.setups[sig] = { signature: sig, createdAt: 0, entries: { entry: { [e.dataSeed]: rawE }, ref: { [e.dataSeed]: rawR } } };
  const keys = Object.keys(bounds);
  const g = marginRows(db, cfg, 'entry', ['ref'], [e.dataSeed], keys)[0]!;
  const margin = cfg.systems.sweep.margin;
  const rows: MarginRow[] = sides(e.claim, cfg.systems.gallery.sameTolerance, margin).map(({ s, c }, i) => ({
    seed: e.dataSeed,
    rivalId: `side${i}`,
    c: c + s * g.c,
    a: Object.fromEntries(keys.map((k) => [k, s * (g.a[k] ?? 0)])),
  }));
  const learned = learnWeights(rows, w, bounds, { ...cfg.systems.sweep, margin: 0 });
  const ok = rows.every((r) => marginOf(r, learned) >= -1e-6);
  return { total, refTotal, gap, holds, diagnosis: ok ? { kind: 'tuning', weights: learned } : { kind: 'missing-term' } };
}

/** The weights a tuning diagnosis actually moves (changes above the learner's numerical dust), in
 *  `keys` order. One definition for the Gallery tab and `npm run gallery`. */
export function tuningMoves(learned: LinearWeights, cfg: Config, keys: readonly string[]): { key: string; from: number; to: number }[] {
  const w0 = linearWeights(cfg);
  return keys
    .map((key) => ({ key, from: w0[key] ?? 0, to: learned[key] ?? 0 }))
    .filter((m) => Math.abs(m.to - m.from) > 1e-6);
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function isGalleryEntry(x: unknown, nParams: number): x is GalleryEntry {
  const e = x as GalleryEntry;
  return (
    !!e &&
    typeof e.id === 'string' &&
    typeof e.name === 'string' &&
    typeof e.note === 'string' &&
    Array.isArray(e.figure) &&
    e.figure.length === nParams &&
    e.figure.every(finite) &&
    finite(e.dataSeed) &&
    (e.claim === 'below' || e.claim === 'atLeast' || e.claim === 'same') &&
    typeof e.reference === 'string' &&
    (e.status === 'holds' || e.status === 'known-violation') &&
    finite(e.createdAt)
  );
}

/** A new entry from a figure; its status is what the claim does under `cfg` right now. */
export function makeEntry(
  fig: Figure,
  dataSeed: number,
  claim: ClaimKind,
  name: string,
  note: string,
  cfg: Config,
  reference = 'bars',
  now = Date.now(),
): GalleryEntry {
  const base: GalleryEntry = {
    id: `gallery-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || 'Untitled counterexample',
    note: note.trim(),
    figure: Array.from(fig, (x) => Math.round(x * 1e4) / 1e4),
    dataSeed,
    claim,
    reference,
    status: 'holds',
    createdAt: now,
  };
  return { ...base, status: evaluateEntry(base, cfg).holds ? 'holds' : 'known-violation' };
}
