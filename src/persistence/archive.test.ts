// src/persistence/archive.test.ts
//
// ADVERSARIAL tests for the run archive (archive.ts). One CONFORMANCE suite runs against BOTH
// ArchiveStore implementations — memoryArchive (the degradation fallback / app-test fake) and
// openArchive over fake-indexeddb (the production path) — so the two can never drift. Targets:
//   • dedup: identical put collides ('existing'; FIRST archivedAt/starred survive); a last-ulp
//     bestTotal difference is a DIFFERENT run (full-precision content guard);
//   • clone discipline: mutating inputs after put, or outputs of list/get, never touches storage;
//   • star round-trip; unknown-id star/remove are no-ops, never throws;
//   • export → JSON → import into an empty store is BIT-identical (figures/values element-wise);
//   • import: collision ORs the starred flag (additive intent), never rewrites archivedAt;
//     garbage (wrong kind/version, figure length 47, NaN, labels/values mismatch, tampered id)
//     is rejected per-entry without touching existing records;
//   • migration: legacy manual saves → starred single-endpoint records exactly once, localStorage
//     cleared only after commit (a failing archive RETAINS it); garbage entries skipped;
//   • degradation: no indexedDB ⇒ openArchive still works (in-memory, session-scoped);
//   • REAL-SESSION integration: stored endpoint exactTotals are recomputable BIT-EXACTLY from
//     (figure, data, snapshot), and a rerun of the same seeds+cfg yields the SAME dedup key —
//     determinism and dedup certified end-to-end.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { config, type Config } from '../config';
import { seedToDataSet } from '../core/data';
import { scoreExact, type Breakdown } from '../core/score';
import { createSession, type SessionResult } from '../optim/session';
import { saveResult, listSerialized } from './store';
import {
  captureRun,
  dedupKey,
  memoryArchive,
  openArchive,
  migrateLegacySaves,
  serializeLibrary,
  toLoadedResult,
  type ArchiveStore,
  type ArchivedRun,
  type CaptureInput,
  type EndpointRecord,
  type LibraryExportV1,
} from './archive';

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

function fakeBreakdown(total: number): Breakdown {
  return {
    total,
    reward: total,
    penalty: 0,
    maxReward: 2,
    quality: total / 2,
    relations: [],
    penalties: [],
    bonuses: { coincidence: 0, relationCoin: [], pairs: [] },
    distinctCarriers: 0,
    censusSize: 0,
  } as unknown as Breakdown;
}

interface RunOpts {
  figureSeed?: number;
  dataSeed?: number;
  bestTotal?: number;
  steps?: number;
  endpointCount?: number;
  archivedAt?: number;
  cfg?: Config;
}

function makeInput(opts: RunOpts = {}): CaptureInput {
  const figureSeed = opts.figureSeed ?? 3;
  const dataSeed = opts.dataSeed ?? 5;
  const bestTotal = opts.bestTotal ?? 1.25;
  const n = opts.endpointCount ?? 2;
  const cfg = opts.cfg ?? config;
  const figure = Float64Array.from({ length: config.N_PARAMS }, (_, i) => i + 0.5);
  const endpoints: EndpointRecord[] = Array.from({ length: n }, (_, i) => ({
    id: i,
    kind: 'initial' as const,
    status: 'plateaued' as const,
    steps: 100 + i,
    exactTotal: bestTotal - i * 0.01,
    figure: Float64Array.from(figure, (x) => x + i),
  }));
  const result: SessionResult = {
    figureSeed,
    dataSeed,
    figure: Float64Array.from(figure),
    data: seedToDataSet(dataSeed),
    topCarriers: { sales: 'page.displacement.magnitude' },
    score: fakeBreakdown(bestTotal),
    converged: true,
    convergedByCap: false,
    steps: opts.steps ?? 500,
    configSnapshot: JSON.parse(JSON.stringify(cfg)) as Config,
  };
  return {
    result,
    endpoints,
    maxSteps: 5000,
    plateauRelEps: 3e-4,
    archivedAt: opts.archivedAt ?? 1000,
  };
}

const makeRun = (opts: RunOpts = {}): ArchivedRun => captureRun(makeInput(opts));

/** The next representable double above x — the smallest possible content difference. */
function nextUlp(x: number): number {
  const f = new Float64Array([x]);
  const i = new BigInt64Array(f.buffer);
  i[0] = i[0]! + 1n;
  return f[0]!;
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

// ---------------------------------------------------------------------------------------------
// The conformance suite — every ArchiveStore implementation must pass all of it
// ---------------------------------------------------------------------------------------------

function describeArchiveContract(name: string, make: () => ArchiveStore): void {
  describe(`ArchiveStore conformance: ${name}`, () => {
    it('put → list round-trips the summary, sorted by archivedAt', async () => {
      const store = make();
      await store.put(makeRun({ figureSeed: 2, archivedAt: 200 }));
      await store.put(makeRun({ figureSeed: 1, archivedAt: 100 }));
      const list = await store.list();
      expect(list.map((s) => s.figureSeed)).toEqual([1, 2]);
      expect(list[0]!.optimizer).toBe('multistart');
      expect(list[0]!.endpointCount).toBe(2);
      expect(list[0]!.starred).toBe(false);
      expect(Array.from(list[0]!.bestFigure)).toHaveLength(config.N_PARAMS);
    });

    it('an identical rerun collides: one record, FIRST archivedAt and starred survive', async () => {
      const store = make();
      const first = await store.put(makeRun({ archivedAt: 100 }));
      expect(first.outcome).toBe('inserted');
      await store.setStarred(first.id, true);
      const second = await store.put(makeRun({ archivedAt: 999 }));
      expect(second).toEqual({ outcome: 'existing', id: first.id });
      const list = await store.list();
      expect(list).toHaveLength(1);
      expect(list[0]!.archivedAt).toBe(100);
      expect(list[0]!.starred).toBe(true);
    });

    it('a bestTotal differing by ONE ULP is a different run (content guard at full precision)', async () => {
      const store = make();
      const t = 1.2345678901234567;
      await store.put(makeRun({ bestTotal: t }));
      const out = await store.put(makeRun({ bestTotal: nextUlp(t) }));
      expect(out.outcome).toBe('inserted');
      expect(await store.list()).toHaveLength(2);
    });

    it('star round-trip; unknown ids are no-ops, not throws', async () => {
      const store = make();
      const { id } = await store.put(makeRun());
      await store.setStarred(id, true);
      expect((await store.list())[0]!.starred).toBe(true);
      await store.setStarred(id, false);
      expect((await store.list())[0]!.starred).toBe(false);
      await store.setStarred('no-such-id', true); // must not throw
      await store.remove('no-such-id'); // must not throw
      expect(await store.list()).toHaveLength(1);
    });

    it('remove deletes summary AND body', async () => {
      const store = make();
      const { id } = await store.put(makeRun());
      await store.remove(id);
      expect(await store.list()).toHaveLength(0);
      expect(await store.get(id)).toBeNull();
    });

    it('get returns the full run; unknown id returns null', async () => {
      const store = make();
      const run = makeRun();
      const { id } = await store.put(run);
      const got = await store.get(id);
      expect(got).not.toBeNull();
      expect(Array.from(got!.body.endpoints[1]!.figure)).toEqual(Array.from(run.body.endpoints[1]!.figure));
      expect(got!.body.configSnapshot.weights).toEqual(config.weights);
      expect(await store.get('nope')).toBeNull();
    });

    it('MUTATION ATTACK: neither mutated inputs after put nor mutated outputs touch storage', async () => {
      const store = make();
      const run = makeRun();
      const original0 = run.summary.bestFigure[0];
      const disabled0 = [...run.summary.disabledCarriers];
      const { id } = await store.put(run);
      // attack the input after the call
      run.summary.bestFigure[0] = -777;
      run.body.endpoints[0]!.figure[0] = -777;
      run.summary.disabledCarriers.push('junk');
      // attack the outputs
      const list = await store.list();
      list[0]!.bestFigure[0] = -888;
      list[0]!.disabledCarriers.push('junk2');
      const got = await store.get(id);
      got!.body.endpoints[0]!.figure[0] = -999;
      got!.summary.starred = true;
      // storage unmoved
      const fresh = await store.get(id);
      expect(fresh!.summary.bestFigure[0]).toBe(original0);
      expect(fresh!.body.endpoints[0]!.figure[0]).toBe(original0);
      expect(fresh!.summary.disabledCarriers).toEqual(disabled0);
      expect(fresh!.summary.starred).toBe(false);
    });

    it('export → JSON → import into an EMPTY store is bit-identical', async () => {
      const store = make();
      const a = await store.put(makeRun({ figureSeed: 7, archivedAt: 50 }));
      await store.put(makeRun({ figureSeed: 8, archivedAt: 60 }));
      await store.setStarred(a.id, true);
      const text = serializeLibrary(await store.exportAll());
      const dest = make();
      const outcome = await dest.importAll(JSON.parse(text));
      expect(outcome).toEqual({ added: 2, starredMerged: 0, skipped: 0, rejected: 0 });
      const [src, dst] = [await store.list(), await dest.list()];
      expect(dst.map((s) => s.id)).toEqual(src.map((s) => s.id));
      expect(dst.map((s) => s.starred)).toEqual(src.map((s) => s.starred));
      expect(dst.map((s) => s.archivedAt)).toEqual(src.map((s) => s.archivedAt));
      for (const s of src) {
        const [fullSrc, fullDst] = [await store.get(s.id), await dest.get(s.id)];
        expect(Array.from(fullDst!.summary.bestFigure)).toEqual(Array.from(fullSrc!.summary.bestFigure));
        expect(Array.from(fullDst!.body.data.values)).toEqual(Array.from(fullSrc!.body.data.values));
        fullSrc!.body.endpoints.forEach((e, i) => {
          expect(Array.from(fullDst!.body.endpoints[i]!.figure)).toEqual(Array.from(e.figure));
          expect(fullDst!.body.endpoints[i]!.exactTotal).toBe(e.exactTotal);
        });
      }
    });

    it('import collision ORs the starred flag and never rewrites archivedAt', async () => {
      const store = make();
      await store.put(makeRun({ archivedAt: 100 })); // unstarred original
      const donor = make();
      const d = await donor.put(makeRun({ archivedAt: 999 }));
      await donor.setStarred(d.id, true);
      const outcome = await store.importAll(JSON.parse(serializeLibrary(await donor.exportAll())));
      expect(outcome).toEqual({ added: 0, starredMerged: 1, skipped: 0, rejected: 0 });
      const list = await store.list();
      expect(list[0]!.starred).toBe(true);
      expect(list[0]!.archivedAt).toBe(100);
      // importing AGAIN: nothing left to merge → skipped
      const again = await store.importAll(JSON.parse(serializeLibrary(await donor.exportAll())));
      expect(again).toEqual({ added: 0, starredMerged: 0, skipped: 1, rejected: 0 });
    });

    it('import rejects garbage per-entry without touching existing records', async () => {
      const store = make();
      const keep = await store.put(makeRun({ archivedAt: 100 }));
      const good = JSON.parse(serializeLibrary(await store.exportAll())) as LibraryExportV1;

      // whole-envelope garbage
      expect(await store.importAll(null)).toEqual({ added: 0, starredMerged: 0, skipped: 0, rejected: 1 });
      expect(await store.importAll({ kind: 'wrong', version: 1, runs: [] })).toEqual({
        added: 0, starredMerged: 0, skipped: 0, rejected: 1,
      });
      expect(await store.importAll({ kind: 'diagram-evolver-library', version: 2, runs: [] })).toEqual({
        added: 0, starredMerged: 0, skipped: 0, rejected: 1,
      });

      // per-entry garbage, one valid NEW entry among them
      const valid = JSON.parse(JSON.stringify(good.runs[0])) as (typeof good.runs)[0];
      valid.summary.figureSeed = 42; // a new run (different key)…
      valid.body.configSnapshot = JSON.parse(JSON.stringify(config)) as Config;
      const shortFigure = JSON.parse(JSON.stringify(good.runs[0])) as (typeof good.runs)[0];
      shortFigure.summary.bestFigure = shortFigure.summary.bestFigure.slice(0, 47);
      const nanFigure = JSON.parse(JSON.stringify(good.runs[0])) as (typeof good.runs)[0];
      (nanFigure.body.endpoints[0]!.figure as unknown[])[3] = 'NaN';
      const mismatch = JSON.parse(JSON.stringify(good.runs[0])) as (typeof good.runs)[0];
      mismatch.body.data.values = mismatch.body.data.values.slice(0, 3);
      const outcome = await store.importAll({
        kind: 'diagram-evolver-library',
        version: 1,
        exportedAt: 0,
        runs: [shortFigure, nanFigure, mismatch, 'not an object', valid],
      });
      expect(outcome).toEqual({ added: 1, starredMerged: 0, skipped: 0, rejected: 4 });
      const list = await store.list();
      expect(list).toHaveLength(2);
      expect(list.some((s) => s.id === keep.id)).toBe(true);
    });

    it('import ignores a tampered id — the recomputed key wins (collision, not duplicate)', async () => {
      const store = make();
      await store.put(makeRun());
      const donor = make();
      await donor.put(makeRun());
      const env = JSON.parse(serializeLibrary(await donor.exportAll())) as LibraryExportV1;
      (env.runs[0]!.summary as { id: string }).id = 'smuggled-unique-id';
      (env.runs[0]!.body as { id: string }).id = 'smuggled-unique-id';
      const outcome = await store.importAll(env);
      expect(outcome).toEqual({ added: 0, starredMerged: 0, skipped: 1, rejected: 0 });
      expect(await store.list()).toHaveLength(1);
      expect(await store.get('smuggled-unique-id')).toBeNull();
    });
  });
}

describeArchiveContract('memoryArchive', () => memoryArchive());
describeArchiveContract('openArchive over IndexedDB', () => {
  // A fresh factory per store = a private database universe (no cross-test bleed).
  vi.stubGlobal('indexedDB', new IDBFactory());
  return openArchive();
});

// ---------------------------------------------------------------------------------------------
// openArchive-specific behavior
// ---------------------------------------------------------------------------------------------

describe('openArchive', () => {
  it('actually persists: a second openArchive over the same database sees the records', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const a = openArchive();
    const { id } = await a.put(makeRun());
    const b = openArchive();
    expect((await b.list()).map((s) => s.id)).toEqual([id]);
    expect(await b.get(id)).not.toBeNull();
  });

  it('degrades to a working in-memory library when IndexedDB is absent', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const store = openArchive();
    const { outcome, id } = await store.put(makeRun());
    expect(outcome).toBe('inserted');
    expect((await store.list())).toHaveLength(1);
    expect(await store.get(id)).not.toBeNull();
    await store.setStarred(id, true);
    expect((await store.list())[0]!.starred).toBe(true);
  });

  it('requests storage persistence exactly once, after the first successful write', async () => {
    vi.resetModules();
    const persist = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('navigator', { storage: { persist } });
    vi.stubGlobal('indexedDB', new IDBFactory());
    const mod = await import('./archive');
    const store = mod.openArchive();
    expect(persist).not.toHaveBeenCalled();
    await store.put(makeRun({ figureSeed: 1 }));
    await store.put(makeRun({ figureSeed: 2 }));
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// captureRun / dedupKey / toLoadedResult
// ---------------------------------------------------------------------------------------------

describe('captureRun', () => {
  it('derives facets from the SNAPSHOT via the configReaders vocabulary', () => {
    const cfg = JSON.parse(JSON.stringify(config)) as Config;
    cfg.optimizer = 'basinhop';
    cfg.aggregation.unit = 'looks';
    cfg.aggregation.matchBonus = false;
    cfg.bonuses.coincidence.weight = 0; // ⇒ setting 'off'
    cfg.carriers.disabled = ['z.b', 'a.a'];
    const run = makeRun({ cfg });
    expect(run.summary.optimizer).toBe('basinhop');
    expect(run.summary.aggregationUnit).toBe('looks');
    expect(run.summary.matchBonus).toBe(false);
    expect(run.summary.coincidence).toBe('off');
    expect(run.summary.disabledCarriers).toEqual(['a.a', 'z.b']); // canonical sorted
    expect(run.summary.id).toContain('o:basinhop');
    expect(run.summary.id).toContain('dis:a.a,z.b');
  });

  it('dedupKey ignores disabled-carrier ORDER but nothing else', () => {
    const base = makeRun().summary;
    const shuffled = { ...base, disabledCarriers: [...base.disabledCarriers].reverse() };
    expect(dedupKey(shuffled)).toBe(dedupKey(base));
    expect(dedupKey({ ...base, steps: base.steps + 1 })).not.toBe(dedupKey(base));
    expect(dedupKey({ ...base, endpointCount: base.endpointCount + 1 })).not.toBe(dedupKey(base));
    expect(dedupKey({ ...base, maxSteps: base.maxSteps + 1 })).not.toBe(dedupKey(base));
  });

  it('toLoadedResult rebuilds the review-mode SessionResult under the run OWN snapshot', () => {
    const run = makeRun();
    const loaded = toLoadedResult(run);
    expect(Array.from(loaded.figure)).toEqual(Array.from(run.summary.bestFigure));
    expect(Array.from(loaded.data.values)).toEqual(Array.from(run.body.data.values));
    expect(loaded.configSnapshot).toEqual(run.body.configSnapshot);
    expect(loaded.score.total).toBe(run.summary.bestTotal);
    // and it must be a CLONE, not an alias
    loaded.figure[0] = -1;
    expect(run.summary.bestFigure[0]).not.toBe(-1);
  });
});

// ---------------------------------------------------------------------------------------------
// Legacy migration
// ---------------------------------------------------------------------------------------------

describe('migrateLegacySaves', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
  });

  it('migrates every legacy save as a STARRED single-endpoint record, in save order, then clears', async () => {
    saveResult(makeInput({ figureSeed: 11, bestTotal: 1.0 }).result);
    saveResult(makeInput({ figureSeed: 22, bestTotal: 1.1 }).result);
    const store = memoryArchive();
    const added = await migrateLegacySaves(store, 5000);
    expect(added).toBe(2);
    const list = await store.list();
    expect(list.map((s) => s.figureSeed)).toEqual([11, 22]); // save order under date sort
    expect(list.every((s) => s.starred)).toBe(true);
    expect(list.every((s) => s.endpointCount === 1)).toBe(true);
    expect(list.map((s) => s.archivedAt)).toEqual([4999, 5000]);
    expect(listSerialized()).toEqual([]); // legacy key cleared
  });

  it('is idempotent: a second migration adds nothing', async () => {
    saveResult(makeInput().result);
    const store = memoryArchive();
    await migrateLegacySaves(store, 5000);
    expect(await migrateLegacySaves(store, 6000)).toBe(0);
    expect(await store.list()).toHaveLength(1);
  });

  it('skips garbage entries without blocking the valid ones, and still clears', async () => {
    saveResult(makeInput({ figureSeed: 11 }).result);
    const raw = JSON.parse(localStorage.getItem('diagram-evolver:results')!) as unknown[];
    raw.unshift({ junk: true }); // a garbage entry BEFORE the valid one
    localStorage.setItem('diagram-evolver:results', JSON.stringify(raw));
    const store = memoryArchive();
    expect(await migrateLegacySaves(store, 5000)).toBe(1);
    expect((await store.list()).map((s) => s.figureSeed)).toEqual([11]);
    expect(listSerialized()).toEqual([]);
  });

  it('RETAINS localStorage when the archive write fails (delete-after-commit)', async () => {
    saveResult(makeInput().result);
    const failing: ArchiveStore = {
      ...memoryArchive(),
      put: () => Promise.reject(new Error('quota')),
    };
    await expect(migrateLegacySaves(failing, 5000)).rejects.toThrow('quota');
    expect(listSerialized()).toHaveLength(1); // NOT cleared — retryable next startup
  });

  it('handles a completely empty / garbage legacy key without throwing', async () => {
    const store = memoryArchive();
    expect(await migrateLegacySaves(store, 5000)).toBe(0);
    localStorage.setItem('diagram-evolver:results', 'not json at all');
    expect(await migrateLegacySaves(store, 5000)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Real-session integration: determinism → dedup, and endpoint breakdowns recomputable bit-exactly
// ---------------------------------------------------------------------------------------------

describe('real-session integration', () => {
  const tinyCfg: Config = {
    ...config,
    evolve: { ...config.evolve, populationSize: 2, maxRestarts: 1 },
    converge: { ...config.converge, maxSteps: 60 },
  };

  function runToDone(): { run: ArchivedRun } {
    const session = createSession(3, 5, tinyCfg);
    let guard = 0;
    while (session.status !== 'done' && guard++ < 10000) session.step();
    expect(session.status).toBe('done');
    const endpoints: EndpointRecord[] = session.allTrajectories().map((t) => ({
      id: t.id,
      kind: t.kind,
      status: t.status,
      steps: t.steps,
      exactTotal: t.exactTotal,
      figure: Float64Array.from(t.figure),
    }));
    const run = captureRun({
      result: session.result(),
      endpoints,
      maxSteps: 60,
      plateauRelEps: tinyCfg.converge.plateauRelEps,
      archivedAt: 1234,
    });
    return { run };
  }

  it('every stored endpoint exactTotal is recomputable BIT-EXACTLY from figure+data+snapshot', () => {
    const { run } = runToDone();
    expect(run.body.endpoints.length).toBeGreaterThanOrEqual(3); // 2 slots + 1 restart
    for (const e of run.body.endpoints) {
      const recomputed = scoreExact(e.figure, run.body.data, run.body.configSnapshot);
      expect(recomputed.total).toBe(e.exactTotal); // === , not toBeCloseTo
    }
  });

  it('an identical rerun produces the IDENTICAL dedup key (determinism certified end-to-end)', () => {
    const a = runToDone().run;
    const b = runToDone().run;
    expect(b.summary.id).toBe(a.summary.id);
    expect(Array.from(b.summary.bestFigure)).toEqual(Array.from(a.summary.bestFigure));
  });
});
