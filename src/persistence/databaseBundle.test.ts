// The bundled database on disk (persistence/databaseBundle.ts + the column form in
// persistence/scoreDb.ts). Invariants, each attacked below:
//   1. LOSSLESS: pack → gzip → gunzip → unpack gives back every float32 bit for bit — NaN (no cell),
//      −0, subnormals, the float32 extremes, values one ulp apart.
//   2. DEDUP IS EXACT: identical columns are stored once; columns one bit apart are both kept.
//   3. DAMAGED BYTES ARE REFUSED: a truncated or padded column file unpacks to nothing, never to
//      shifted values.
//   4. THE BUNDLED FILES are whole and lean: every column is read by some table, no two are equal,
//      and each file stays well under GitHub's 100 MB per-file limit.

import { describe, it, expect } from 'vitest';
import { emptyDb, type RawTerms, type ScoreDbData } from '../core/systems/scoreDb';
import { packColumns, unpack, type ColumnScoreDb } from './scoreDb';
import { bundleFiles, gunzip, gzip, joinBundle, loadBundledDatabase, scoresFileOf } from './databaseBundle';

const cell = (rel: number, raw: number, carried?: number): RawTerms => ({ rel: { order: rel, sales: -rel }, raw: { 'pen:x': raw }, ...(carried === undefined ? {} : { carried: { order: carried } }) });

/** Every cell of every table, as [signature|system|seed|part|key, value]. */
function cells(db: ScoreDbData): Map<string, number> {
  const out = new Map<string, number>();
  for (const sig of Object.keys(db.setups))
    for (const [sys, bySeed] of Object.entries(db.setups[sig]!.entries))
      for (const [seed, r] of Object.entries(bySeed))
        for (const part of ['rel', 'raw', 'carried'] as const) for (const [k, v] of Object.entries(r[part] ?? {})) out.set(`${sig}|${sys}|${seed}|${part}|${k}`, v);
  return out;
}
const bits = (x: number): number => new Uint32Array(Float32Array.of(x).buffer)[0]!;

const NASTY = [0, -0, 1, -1, 1e-45, -1e-45, 1.1754942e-38, 3.4028235e38, -3.4028235e38, 9.49e19, -3.31e-14, Math.fround(0.1), 0.1, 1 / 3, Math.fround(1) + 2 ** -23];

function nastyDb(): ScoreDbData {
  const db = emptyDb();
  const a = (db.setups.A = { signature: 'A', createdAt: 1, entries: {} as Record<string, Record<number, RawTerms>> });
  const b = (db.setups.B = { signature: 'B', createdAt: 2, entries: {} as Record<string, Record<number, RawTerms>> });
  NASTY.forEach((x, i) => {
    (a.entries[`s${i}`] ??= {})[1] = cell(x, NASTY[(i + 3) % NASTY.length]!, i % 2);
    (a.entries[`s${i}`] ??= {})[7] = cell(-x, x, 1);
    // B shares A's raw column exactly; its rel differs from A's in one cell by one ulp
    (b.entries[`s${i}`] ??= {})[1] = cell(i === 4 ? Math.fround(x) + 2 ** -149 : x, NASTY[(i + 3) % NASTY.length]!, i % 2);
    if (i !== 9) (b.entries[`s${i}`] ??= {})[7] = cell(-x, x, 1); // s9 has no seed-7 cell in B
  });
  return db;
}

async function roundTrip(db: ScoreDbData): Promise<ScoreDbData> {
  const { meta, data } = packColumns(db);
  const back = await gunzip(await gzip(data));
  return unpack({ ...JSON.parse(JSON.stringify(meta)), data: back });
}

describe('database bundle: the column form is lossless', () => {
  it('every cell comes back as its float32, bit for bit', async () => {
    const db = nastyDb();
    const want = cells(db);
    const got = cells(await roundTrip(db));
    expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [k, v] of want) expect(bits(got.get(k)!), k).toBe(bits(v));
    // −0 survives as −0, not +0
    expect(Object.is(cells(await roundTrip(db)).get('A|s1|1|rel|order'), -0)).toBe(true);
  });

  it('a missing cell stays missing (NaN in the column is "no cell", never a value)', async () => {
    const back = await roundTrip(nastyDb());
    expect(back.setups.B!.entries.s9![7]).toBeUndefined();
    expect(back.setups.A!.entries.s9![7]).toBeDefined();
  });

  it('old tables without baseline keys come back without them', async () => {
    const db = emptyDb();
    db.setups.s = { signature: 's', createdAt: 1, entries: { a: { 1: cell(0.5, 0.25) } } };
    expect((await roundTrip(db)).setups.s!.entries.a![1]!.carried).toBeUndefined();
  });
});

describe('database bundle: dedup is exact', () => {
  it('identical columns are stored once; one ulp apart, both are kept', () => {
    const { meta } = packColumns(nastyDb());
    const [A, B] = meta.tables;
    const col = (t: typeof A, part: 'rel' | 'raw', k: string): number => t!.cols[(part === 'rel' ? 0 : t!.rel.length) + t![part].indexOf(k)]!;
    expect(col(A, 'rel', 'order')).not.toBe(col(B, 'rel', 'order')); // one cell one ulp apart
    // raw differs only in B's missing s9/seed-7 cell (NaN): not identical either
    expect(col(A, 'raw', 'pen:x')).not.toBe(col(B, 'raw', 'pen:x'));
    // the same table twice: every column shared
    const db = emptyDb();
    db.setups.A = nastyDb().setups.A!;
    db.setups.C = { ...nastyDb().setups.A!, signature: 'C' };
    const two = packColumns(db).meta;
    expect(two.tables[1]!.cols).toEqual(two.tables[0]!.cols);
    expect(two.columns).toBe(new Set(two.tables[0]!.cols).size);
  });
});

describe('database bundle: damaged bytes are refused', () => {
  it('a truncated, padded or missing column file unpacks to no tables', () => {
    const { meta, data } = packColumns(nastyDb());
    const m = JSON.parse(JSON.stringify(meta));
    expect(Object.keys(unpack({ ...m, data }).setups)).toHaveLength(2);
    for (const bad of [data.subarray(0, data.length - 4), new Uint8Array([...data, 0, 0, 0, 0]), undefined, Array.from(data)])
      expect(Object.keys(unpack({ ...m, data: bad }).setups)).toHaveLength(0);
  });

  it('a file that is not gzip is an error, not garbage', async () => {
    await expect(gunzip(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toThrow();
  });
});

describe('database bundle: the two files', () => {
  it('bundleFiles → joinBundle gives the bundle back with its scores whole', async () => {
    const db = nastyDb();
    const base = { version: 2 as const, readings: ['r'], seeds: [1, 7], enumeration: { dataSeed: 1, specCount: 0, feasible: 0, uncanonical: 0 }, systems: [], createdAt: 5 };
    const files = await bundleFiles(base, db);
    const parsed = JSON.parse(files.json);
    expect(parsed.scores.data).toBeUndefined(); // the JSON holds no score values
    const back = (await joinBundle(parsed, files.scores)) as typeof base & { scores: ColumnScoreDb };
    expect(back.readings).toEqual(['r']);
    const want = cells(db);
    const got = cells(unpack(back.scores));
    for (const [k, v] of want) expect(bits(got.get(k)!), k).toBe(bits(v));
  });

  it('the scores file sits beside its JSON under the name the loader reads', () => {
    expect(scoresFileOf('src/core/systems/database.json')).toBe('src/core/systems/database.scores.bin');
    expect(scoresFileOf('/tmp/out.json')).toBe('/tmp/out.scores.bin');
  });
});

describe('database bundle: the bundled files', () => {
  it('every column is read by some table and no two columns are equal', async () => {
    const b = (await loadBundledDatabase()) as { scores: ColumnScoreDb };
    const s = b.scores;
    const n = 4 * s.systems.length * s.seeds.length;
    expect(s.data.length).toBe(n * s.columns);
    const used = new Set(s.tables.flatMap((t) => t.cols));
    expect(used.size).toBe(s.columns);
    expect(Math.max(...used)).toBe(s.columns - 1);
    const seen = new Set<string>();
    for (let k = 0; k < s.columns; k++) {
      // a cheap fingerprint first, the bytes only on a clash
      const c = s.data.subarray(k * n, (k + 1) * n);
      let h = 0x811c9dc5;
      for (let i = 0; i < c.length; i += 7) h = Math.imul(h ^ c[i]!, 0x01000193);
      const key = String(h >>> 0);
      if (seen.has(key))
        for (let j = 0; j < k; j++) expect(c.every((x, i) => x === s.data[j * n + i]), `columns ${j} and ${k}`).toBe(false);
      seen.add(key);
    }
  }, 60_000);

  it('each file stays under GitHub’s 100 MB per-file limit, with room to spare', async () => {
    const fs = 'node:fs/promises';
    const { stat } = (await import(/* @vite-ignore */ fs)) as { stat(u: URL): Promise<{ size: number }> };
    for (const f of ['database.json', 'database.scores.bin']) {
      const { size } = await stat(new URL(`../core/systems/${f}`, import.meta.url));
      expect(size, f).toBeLessThan(80e6);
    }
  });
});
