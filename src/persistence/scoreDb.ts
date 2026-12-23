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

// ── the column form (the bundled database; binary since 2026-12-20) ─────────────────────────
// 100 datasets × two data families × two score kinds × every structural setup is millions of
// cells, but most setups share most terms (a switch changes one or two of them): every term of
// every table is a COLUMN over (system × seed), and identical columns are stored once.
//
// The column VALUES are binary, not JSON: `packColumns` gives the JSON-safe metadata (which
// column each table's terms read) and one byte array holding every column as float32. Each column
// is BYTE-PLANE SHUFFLED — its n floats' first bytes, then their second bytes, … — so a
// general-purpose compressor (persistence/databaseBundle.ts gzips it) sees the slowly varying
// sign/exponent bytes side by side. Lossless: every float32 comes back bit for bit. (Until
// 2026-12-20 the columns were base64 text inside the JSON: a third larger, and uncompressible.)

export interface ColumnScoreMeta {
  version: 3;
  systems: string[];
  seeds: number[];
  /** How many distinct columns `data` holds (each systems.length × seeds.length float32, system-major;
   *  NaN = no cell, a system not scored). */
  columns: number;
  tables: { signature: string; createdAt: number; rel: string[]; raw: string[]; /** baseline keys (absent before 2026-12-18) */ carried?: string[]; /** column index per rel, raw, then carried key */ cols: number[] }[];
}
/** The metadata with its column bytes attached (what `unpack` reads). */
export type ColumnScoreDb = ColumnScoreMeta & { data: Uint8Array };

/** Byte-plane shuffle of one column into `out` at `at` (4·a.length bytes). */
function shuffleInto(a: Float32Array, out: Uint8Array, at: number): void {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const n = a.length;
  for (let i = 0; i < n; i++) for (let p = 0; p < 4; p++) out[at + p * n + i] = u[4 * i + p]!;
}
/** Column `k` of `data` (n floats each), unshuffled. */
function unshuffle(data: Uint8Array, k: number, n: number): Float32Array {
  const u = new Uint8Array(4 * n);
  const at = 4 * n * k;
  for (let p = 0; p < 4; p++) for (let i = 0; i < n; i++) u[4 * i + p] = data[at + p * n + i]!;
  return new Float32Array(u.buffer);
}

/** FNV-1a over a column's 32-bit words: buckets candidates for the exact duplicate check. */
function hashColumn(a: Float32Array): number {
  const w = new Uint32Array(a.buffer, a.byteOffset, a.length);
  let h = 0x811c9dc5;
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i]!, 0x01000193);
  return h >>> 0;
}
const sameBits = (a: Float32Array, b: Float32Array): boolean => {
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};

/** The column form of `db` (float32: ~7 significant digits): metadata + the shuffled column bytes. */
export function packColumns(db: ScoreDbData): { meta: ColumnScoreMeta; data: Uint8Array } {
  const sysSet = new Set<string>();
  const seedSet = new Set<number>();
  for (const t of Object.values(db.setups))
    for (const [sys, bySeed] of Object.entries(t.entries)) {
      sysSet.add(sys);
      for (const seed of Object.keys(bySeed)) seedSet.add(Number(seed));
    }
  const systems = [...sysSet].sort();
  const seeds = [...seedSet].sort((a, b) => a - b);
  const columns: Float32Array[] = [];
  const byHash = new Map<number, number[]>();
  const tables: ColumnScoreMeta['tables'] = [];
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
      const h = hashColumn(a);
      const bucket = byHash.get(h) ?? [];
      const c = bucket.find((x) => sameBits(columns[x]!, a));
      if (c !== undefined) return c;
      bucket.push(columns.length);
      byHash.set(h, bucket);
      columns.push(a);
      return columns.length - 1;
    });
    tables.push({ signature: t.signature, createdAt: t.createdAt, rel, raw, ...(carried.length ? { carried } : {}), cols });
  }
  const n = systems.length * seeds.length;
  const data = new Uint8Array(4 * n * columns.length);
  columns.forEach((a, k) => shuffleInto(a, data, 4 * n * k));
  return { meta: { version: 3, systems, seeds, columns: columns.length, tables }, data };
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
  const n = pk.systems.length * S;
  const decoded = new Map<number, Float32Array>();
  const col = (k: number): Float32Array => {
    let a = decoded.get(k);
    if (!a) decoded.set(k, (a = unshuffle(pk.data, k, n)));
    return a;
  };
  for (const t of pk.tables) defineLazyTable(db.setups, t.signature, () => buildTable(t, col, pk, S));
  return db;
}

/** Is `p` the column form with its bytes attached, every column whole? */
const isColumnScoreDb = (p: unknown): p is ColumnScoreDb => {
  const c = p as ColumnScoreDb;
  return !!c && c.version === 3 && Array.isArray(c.systems) && Array.isArray(c.seeds) && Array.isArray(c.tables) && c.data instanceof Uint8Array && c.data.length === 4 * c.columns * c.systems.length * c.seeds.length;
};

function buildTable(t: ColumnScoreMeta['tables'][number], col: (k: number) => Float32Array, pk: ColumnScoreDb, S: number): SetupTable {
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
  if (isColumnScoreDb(p)) return unpackColumns(p);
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
