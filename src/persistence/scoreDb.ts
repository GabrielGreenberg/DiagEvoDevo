// src/persistence/scoreDb.ts
//
// The system score database (core/systems/scoreDb), persisted to localStorage in a compact form:
// each setup table stores its term keys once and every cell as a plain number array, so a table of
// ~11 systems × 50 datasets is ~60 KB. When the browser's quota is hit, the OLDEST setup tables are
// dropped until the rest fits (the database is a cache of exact, reproducible scores: anything
// dropped can be recomputed). Export / import move the whole database as a JSON file.

import { storage } from './storage';
import { emptyDb, type RawTerms, type ScoreDbData, type SetupTable } from '../core/systems/scoreDb';

const KEY = 'diagram-evolver:scoredb';

export interface PackedTable {
  signature: string;
  createdAt: number;
  rel: string[];
  raw: string[];
  /** systemId → seed → [rel values…, raw values…] */
  cells: Record<string, Record<string, number[]>>;
}
export interface PackedScoreDb {
  version: 1;
  tables: PackedTable[];
}

/** The compact form (term keys once per table, each cell a number array). `digits` rounds the
 *  cells to that many significant digits (the bundled database; storage keeps them exact). */
export function pack(db: ScoreDbData, digits?: number): PackedScoreDb {
  return {
    version: 1,
    tables: Object.values(db.setups).map((t) => {
      const first = Object.values(t.entries).flatMap((e) => Object.values(e))[0];
      const rel = first ? Object.keys(first.rel).sort() : [];
      const raw = first ? Object.keys(first.raw).sort() : [];
      const cells: PackedTable['cells'] = {};
      for (const [sys, bySeed] of Object.entries(t.entries)) {
        cells[sys] = {};
        for (const [seed, r] of Object.entries(bySeed)) cells[sys]![seed] = [...rel.map((k) => r.rel[k] ?? 0), ...raw.map((k) => r.raw[k] ?? 0)].map((x) => (digits ? Number(x.toPrecision(digits)) : x));
      }
      return { signature: t.signature, createdAt: t.createdAt, rel, raw, cells };
    }),
  };
}

export function unpack(p: unknown): ScoreDbData {
  const db = emptyDb();
  const pk = p as PackedScoreDb;
  if (!pk || pk.version !== 1 || !Array.isArray(pk.tables)) return db;
  for (const t of pk.tables) {
    if (!t || typeof t.signature !== 'string' || !Array.isArray(t.rel) || !Array.isArray(t.raw) || !t.cells) continue;
    const n = t.rel.length + t.raw.length;
    const table: SetupTable = { signature: t.signature, createdAt: Number(t.createdAt) || 0, entries: {} };
    for (const [sys, bySeed] of Object.entries(t.cells)) {
      for (const [seed, arr] of Object.entries(bySeed ?? {})) {
        if (!Array.isArray(arr) || arr.length !== n || !arr.every((x) => typeof x === 'number' && Number.isFinite(x))) continue;
        const r: RawTerms = { rel: {}, raw: {} };
        t.rel.forEach((k, i) => (r.rel[k] = arr[i]!));
        t.raw.forEach((k, i) => (r.raw[k] = arr[t.rel.length + i]!));
        (table.entries[sys] ??= {})[seed] = r;
      }
    }
    db.setups[t.signature] = table;
  }
  return db;
}

export function loadScoreDb(): ScoreDbData {
  const s = storage();
  if (!s) return emptyDb();
  try {
    return unpack(JSON.parse(s.getItem(KEY) ?? 'null'));
  } catch {
    return emptyDb();
  }
}

/** Save; on a quota error drop the oldest tables (never the newest) until it fits. Returns the
 *  signatures dropped. */
export function saveScoreDb(db: ScoreDbData): string[] {
  const s = storage();
  if (!s) return [];
  const dropped: string[] = [];
  for (;;) {
    try {
      s.setItem(KEY, JSON.stringify(pack(db)));
      return dropped;
    } catch {
      const tables = Object.values(db.setups).sort((a, b) => a.createdAt - b.createdAt);
      if (tables.length <= 1) return dropped;
      delete db.setups[tables[0]!.signature];
      dropped.push(tables[0]!.signature);
    }
  }
}

export const exportScoreDb = (db: ScoreDbData): string => JSON.stringify(pack(db));

/** Merge an exported database into `db` (cells already present are kept). */
export function importScoreDb(db: ScoreDbData, json: string): number {
  const inc = unpack(JSON.parse(json));
  let added = 0;
  for (const t of Object.values(inc.setups)) {
    const mine = (db.setups[t.signature] ??= { signature: t.signature, createdAt: t.createdAt, entries: {} });
    for (const [sys, bySeed] of Object.entries(t.entries))
      for (const [seed, r] of Object.entries(bySeed)) {
        const m = (mine.entries[sys] ??= {});
        if (!m[seed]) {
          m[seed] = r;
          added++;
        }
      }
  }
  return added;
}
