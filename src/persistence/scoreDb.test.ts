// @vitest-environment jsdom
// src/persistence/scoreDb.test.ts — the score database's storage. Invariants under attack:
//   • pack/unpack round-trips EXACTLY (every bit of every raw term), so a stored ranking equals a
//     freshly computed one;
//   • import MERGES (never overwrites a stored cell) and rejects garbage;
//   • under a storage quota the OLDEST setups are dropped, never the newest, and saving never throws;
//   • malformed cells are dropped on load instead of poisoning a ranking.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { config } from '../config';
import { BUILTIN_SYSTEMS } from '../core/systems/builtins';
import { emptyDb, fillSteps, rank, structuralSignature, type ScoreDbData } from '../core/systems/scoreDb';
import { loadScoreDb, saveScoreDb, exportScoreDb, importScoreDb } from './scoreDb';

const drain = (g: Generator<unknown, void, void>): void => {
  for (let r = g.next(); !r.done; r = g.next());
};
const systems = BUILTIN_SYSTEMS.slice(0, 4);
const seeds = [1, 2, 3];
function filled(cfg = config): ScoreDbData {
  const db = emptyDb();
  drain(fillSteps(db, cfg, systems, seeds));
  return db;
}

describe('score database storage', () => {
  beforeEach(() => localStorage.removeItem('diagram-evolver:scoredb'));

  it('round-trips exactly: the stored ranking equals the computed one, bit for bit', () => {
    const db = filled();
    saveScoreDb(db);
    const back = loadScoreDb();
    expect(back.setups[structuralSignature(config)]!.entries).toEqual(db.setups[structuralSignature(config)]!.entries);
    expect(rank(back, config, systems, seeds)).toEqual(rank(db, config, systems, seeds));
  });

  it('import merges and never overwrites; garbage is rejected', () => {
    const a = filled();
    const sig = structuralSignature(config);
    const b = emptyDb();
    b.setups[sig] = { signature: sig, createdAt: 0, entries: { bars: { '1': { rel: { sales: 99, order: 99 }, raw: { 'pen:offPageInk': 0 } } } } };
    const added = importScoreDb(b, exportScoreDb(a));
    expect(added).toBe(systems.length * seeds.length - 1);
    expect(b.setups[sig]!.entries.bars!['1']!.rel.sales).toBe(99);
    expect(() => importScoreDb(b, 'not json')).toThrow();
    expect(importScoreDb(b, '{"version":2}')).toBe(0);
  });

  it('a malformed stored cell is dropped on load, the rest kept', () => {
    saveScoreDb(filled());
    const raw = JSON.parse(localStorage.getItem('diagram-evolver:scoredb')!);
    raw.tables[0].cells.bars['1'] = [1, 'x'];
    localStorage.setItem('diagram-evolver:scoredb', JSON.stringify(raw));
    const back = loadScoreDb();
    expect(back.setups[structuralSignature(config)]!.entries.bars!['1']).toBeUndefined();
    expect(back.setups[structuralSignature(config)]!.entries.bars!['2']).toBeDefined();
    localStorage.setItem('diagram-evolver:scoredb', '{{{');
    expect(loadScoreDb().setups).toEqual({});
  });

  it('under a quota, the oldest setups are dropped first and saving never throws', () => {
    const db = filled();
    const other = { ...config, weights: { ...config.weights, w_int: 0.123 } };
    drain(fillSteps(db, other, systems, seeds));
    db.setups[structuralSignature(config)]!.createdAt = 1; // the older one
    db.setups[structuralSignature(other)]!.createdAt = 2;
    const real = Storage.prototype.setItem;
    let calls = 0;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (calls++ === 0) throw new DOMException('quota', 'QuotaExceededError');
      real.call(this, k, v);
    });
    const dropped = saveScoreDb(db);
    spy.mockRestore();
    expect(dropped).toEqual([structuralSignature(config)]);
    expect(Object.keys(loadScoreDb().setups)).toEqual([structuralSignature(other)]);
  });
});
