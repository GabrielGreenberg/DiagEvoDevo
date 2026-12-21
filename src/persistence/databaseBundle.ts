// src/persistence/databaseBundle.ts
//
// The bundled SYSTEM DATABASE on disk (core/systems/database.ts DatabaseBundle) is TWO files:
//
//   database.json        everything but the score values: readings, seeds, the systems and their
//                        drawings, and the score metadata (persistence/scoreDb.ts ColumnScoreMeta)
//   database.scores.bin  the score columns: gzip of the byte-shuffled float32 columns (packColumns)
//
// Lossless: the bytes unpack to the very float32 values the scorer stored. `bundleFiles` writes
// the pair (scripts/database.ts); `loadBundledDatabase` reads it back into one bundle whose
// `scores` `unpack` reads (the Database tab, the tests and the scripts all load it here).
// gzip is the platform's CompressionStream / DecompressionStream: the same code in the browser and
// in node, no dependency.

import type { DatabaseBundle } from '../core/systems/database';
import type { ScoreDbData } from '../core/systems/scoreDb';
import { packColumns, type ColumnScoreDb, type ColumnScoreMeta } from './scoreDb';

/** The scores file that goes with a bundle's JSON file (`x/database.json` → `x/database.scores.bin`). */
export const scoresFileOf = (jsonFile: string): string => jsonFile.replace(/\.json$/, '') + '.scores.bin';

// Vite resolves this to the emitted asset in the browser; under node (tests, vite-node scripts)
// it stays a file: URL.
const BUNDLED_SCORES = new URL('../core/systems/database.scores.bin', import.meta.url);

async function through(bytes: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export const gzip = (bytes: Uint8Array): Promise<Uint8Array> => through(bytes, new CompressionStream('gzip'));
export const gunzip = (bytes: Uint8Array): Promise<Uint8Array> => through(bytes, new DecompressionStream('gzip'));

/** The two files of `bundle`, its scores packed from `db`. */
export async function bundleFiles(bundle: Omit<DatabaseBundle, 'scores'>, db: ScoreDbData): Promise<{ json: string; scores: Uint8Array }> {
  const { meta, data } = packColumns(db);
  const b: DatabaseBundle = { ...bundle, scores: meta };
  return { json: JSON.stringify(b), scores: await gzip(data) };
}

/** A bundle read from its JSON (parsed) and its scores file's bytes: `scores` gets its columns. */
export async function joinBundle(json: unknown, scoresFile: Uint8Array): Promise<unknown> {
  const b = json as { scores?: ColumnScoreMeta };
  if (!b || typeof b !== 'object' || !b.scores) return json;
  const scores: ColumnScoreDb = { ...b.scores, data: await gunzip(scoresFile) };
  return { ...b, scores };
}

async function readScoresFile(url: URL): Promise<Uint8Array> {
  if (url.protocol === 'file:') {
    const fs = 'node:fs/promises'; // node only (tests, scripts): kept out of the browser build
    const { readFile } = (await import(/* @vite-ignore */ fs)) as { readFile(u: URL): Promise<Uint8Array> };
    return new Uint8Array(await readFile(url));
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`system database scores: ${r.status} ${r.statusText}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** The bundled database (core/systems/database.json + database.scores.bin), whole. */
export async function loadBundledDatabase(): Promise<unknown> {
  const [json, bytes] = await Promise.all([import('../core/systems/database.json').then((m: { default: unknown }) => m.default), readScoresFile(BUNDLED_SCORES)]);
  return joinBundle(json, bytes);
}
