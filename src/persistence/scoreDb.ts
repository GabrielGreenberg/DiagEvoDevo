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
  /** Baseline keys (RawTerms.carried); absent in tables packed before 2026-12-18. */
  carried?: string[];
  /** systemId → seed → [rel values…, raw values…, carried values…] */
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
      const carried = first?.carried ? Object.keys(first.carried).sort() : [];
      const cells: PackedTable['cells'] = {};
      for (const [sys, bySeed] of Object.entries(t.entries)) {
        cells[sys] = {};
        for (const [seed, r] of Object.entries(bySeed)) cells[sys]![seed] = [...rel.map((k) => r.rel[k] ?? 0), ...raw.map((k) => r.raw[k] ?? 0), ...carried.map((k) => r.carried?.[k] ?? 0)].map((x) => (digits ? Number(x.toPrecision(digits)) : x));
      }
      return { signature: t.signature, createdAt: t.createdAt, rel, raw, ...(carried.length ? { carried } : {}), cells };
    }),
  };
}

// ── the column form (the bundled database, 2026-12-16) ──────────────────────────────────────
// 100 datasets × two data families × every structural setup is millions of cells, but most setups
// share most terms (a switch changes one or two of them): every term of every table is a COLUMN
// over (system × seed), and identical columns are stored once, as base64 float32.

export interface ColumnScoreDb {
  version: 2;
  systems: string[];
  seeds: number[];
  /** Distinct columns: base64 of Float32Array(systems.length × seeds.length), system-major; NaN =
   *  no cell (a system not scored). */
  columns: string[];
  tables: { signature: string; createdAt: number; rel: string[]; raw: string[]; /** baseline keys (absent before 2026-12-18) */ carried?: string[]; /** column index per rel, raw, then carried key */ cols: number[] }[];
}

const toB64 = (a: Float32Array): string => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b: string): Float32Array => {
  const s = atob(b);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return new Float32Array(u.buffer);
};

/** The column form of `db` (float32: ~7 significant digits). */
export function packColumns(db: ScoreDbData): ColumnScoreDb {
  const sysSet = new Set<string>();
  const seedSet = new Set<number>();
  for (const t of Object.values(db.setups))
    for (const [sys, bySeed] of Object.entries(t.entries)) {
      sysSet.add(sys);
      for (const seed of Object.keys(bySeed)) seedSet.add(Number(seed));
    }
  const systems = [...sysSet].sort();
  const seeds = [...seedSet].sort((a, b) => a - b);
  const columns: string[] = [];
  const index = new Map<string, number>();
  const tables: ColumnScoreDb['tables'] = [];
  for (const t of Object.values(db.setups)) {
    const first = Object.values(t.entries).flatMap((e) => Object.values(e))[0];
    const rel = first ? Object.keys(first.rel).sort() : [];
    const raw = first ? Object.keys(first.raw).sort() : [];
    const carried = first?.carried ? Object.keys(first.carried).sort() : [];
    const cols = [...rel.map((k) => ['rel', k] as const), ...raw.map((k) => ['raw', k] as const), ...carried.map((k) => ['carried', k] as const)].map(([part, k]) => {
      const a = new Float32Array(systems.length * seeds.length).fill(NaN);
      systems.forEach((sys, i) => seeds.forEach((seed, j) => {
        const r = t.entries[sys]?.[seed];
        if (r) a[i * seeds.length + j] = r[part]?.[k] ?? 0;
      }));
      const b64 = toB64(a);
      let c = index.get(b64);
      if (c === undefined) {
        c = columns.length;
        columns.push(b64);
        index.set(b64, c);
      }
      return c;
    });
    tables.push({ signature: t.signature, createdAt: t.createdAt, rel, raw, ...(carried.length ? { carried } : {}), cols });
  }
  return { version: 2, systems, seeds, columns, tables };
}

/**
 * Put `sig` on `setups` as a LAZY table: built by `build` on first read, then stored as a plain
 * value. The bundled database holds ~50 setups × ~450 systems × 100 datasets; materialized at once
 * that is millions of objects (the browser and the tests ran out of memory, 2026-12-17), while a
 * view only ever reads its own setup and the Default one. Object.keys lists every table without
 * building any; a write replaces the getter with the value.
 */
export function defineLazyTable(setups: Record<string, SetupTable>, sig: string, build: () => SetupTable): void {
  const settle = (v: SetupTable): void => {
    Object.defineProperty(setups, sig, { value: v, writable: true, enumerable: true, configurable: true });
  };
  Object.defineProperty(setups, sig, {
    enumerable: true,
    configurable: true,
    get() {
      const v = build();
      settle(v);
      return v;
    },
    set(v: SetupTable) {
      settle(v);
    },
  });
}

function unpackColumns(pk: ColumnScoreDb): ScoreDbData {
  const db = emptyDb();
  const S = pk.seeds.length;
  const decoded = new Map<number, Float32Array>();
  const col = (k: number): Float32Array => {
    let a = decoded.get(k);
    if (!a) decoded.set(k, (a = fromB64(pk.columns[k]!)));
    return a;
  };
  for (const t of pk.tables) defineLazyTable(db.setups, t.signature, () => buildTable(t, col, pk, S));
  return db;
}

function buildTable(t: ColumnScoreDb['tables'][number], col: (k: number) => Float32Array, pk: ColumnScoreDb, S: number): SetupTable {
  const cols = t.cols.map(col);
  const nr = t.rel.length;
  const table: SetupTable = { signature: t.signature, createdAt: t.createdAt, entries: {} };
  pk.systems.forEach((sys, i) => {
    pk.seeds.forEach((seed, j) => {
      const at = i * S + j;
      if (Number.isNaN(cols[0]?.[at] ?? NaN)) return;
      const r: RawTerms = { rel: {}, raw: {} };
      t.rel.forEach((k, q) => (r.rel[k] = cols[q]![at]!));
      t.raw.forEach((k, q) => (r.raw[k] = cols[nr + q]![at]!));
      if (t.carried?.length) {
        const c: Record<string, number> = {};
        t.carried.forEach((k, q) => (c[k] = cols[nr + t.raw.length + q]![at]!));
        r.carried = c;
      }
      (table.entries[sys] ??= {})[seed] = r;
    });
  });
  return table;
}

export function unpack(p: unknown): ScoreDbData {
  const db = emptyDb();
  if ((p as ColumnScoreDb)?.version === 2 && Array.isArray((p as ColumnScoreDb).columns)) return unpackColumns(p as ColumnScoreDb);
  const pk = p as PackedScoreDb;
  if (!pk || pk.version !== 1 || !Array.isArray(pk.tables)) return db;
  for (const t of pk.tables) {
    if (!t || typeof t.signature !== 'string' || !Array.isArray(t.rel) || !Array.isArray(t.raw) || !t.cells) continue;
    const carried = Array.isArray(t.carried) ? t.carried : [];
    const n = t.rel.length + t.raw.length + carried.length;
    const table: SetupTable = { signature: t.signature, createdAt: Number(t.createdAt) || 0, entries: {} };
    for (const [sys, bySeed] of Object.entries(t.cells)) {
      for (const [seed, arr] of Object.entries(bySeed ?? {})) {
        if (!Array.isArray(arr) || arr.length !== n || !arr.every((x) => typeof x === 'number' && Number.isFinite(x))) continue;
        const r: RawTerms = { rel: {}, raw: {} };
        t.rel.forEach((k, i) => (r.rel[k] = arr[i]!));
        t.raw.forEach((k, i) => (r.raw[k] = arr[t.rel.length + i]!));
        if (carried.length) {
          const c: Record<string, number> = {};
          carried.forEach((k, i) => (c[k] = arr[t.rel.length + t.raw.length + i]!));
          r.carried = c;
        }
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
