// src/persistence/archive.ts
//
// The RUN LIBRARY: every completed run auto-archives here (ARCHITECTURE.md §GUI); records are
// self-describing (seeds + full config snapshot + every trajectory endpoint) so any archived run
// re-displays under its OWN objective — the GUI-reproducibility principle — and, the app being
// deterministic, is reproducible from its seeds + snapshot.
//
// Shape decisions (run-library pass, 2026-08-05):
//   • SUMMARY/BODY SPLIT — object store 'runs' holds the small list-view record (facets, best
//     figure for the thumbnail, starred); 'runBodies' holds the heavy remainder (snapshot,
//     dataset, best Breakdown, all endpoints), 1:1 by id, written in ONE transaction. The library
//     list never pays for bodies.
//   • ENDPOINT BREAKDOWNS ARE NOT STORED — a basin-hop run has chains×(1+hops) ≈ 183 endpoints
//     at ~10KB of Breakdown each. Endpoints keep figure + exactTotal only; a Breakdown is
//     recomputable BIT-EXACTLY as scoreExact(figure, body.data, body.configSnapshot) (pinned by
//     archive.test.ts against a real session).
//   • DEDUP KEY = RECORD ID — a readable compound string of the run's identity (seeds, optimizer,
//     live caps, objective facets) plus content guards (endpoint count, session steps, best total
//     at full precision: Number→string is shortest-round-trip exact). Identical reruns of a
//     deterministic app collide on `add` (ConstraintError) and the FIRST record wins — its
//     archivedAt and starred survive. Content guards matter because live mid-run cap edits are
//     NOT in the snapshot: settings identity alone would lie.
//   • FACETS COME FROM THE SNAPSHOT via src/configReaders — the same defensive readers the score
//     panel displays with, so the library can never disagree with the panels. maxSteps /
//     plateauRelEps / optimizer-at-capture are the exceptions the snapshot cannot carry (live
//     setters; pre-stamp snapshots) and are captured from app state.
//   • DEGRADATION — no usable IndexedDB (jsdom, lockdown) ⇒ openArchive() falls back to the
//     in-memory store: the session still gets a working, non-persistent library and nothing
//     throws (the storage.ts philosophy). memoryArchive() doubles as the app-test fake; one
//     conformance suite (archive.test.ts) runs against BOTH so they cannot drift.
//   • Float64Array figures are stored NATIVELY (IndexedDB structured clone); number[] exists only
//     in the JSON export envelope (LibraryExportV1).

import { config, type Config } from '../config';
import type { Breakdown } from '../core/score';
import type { SessionResult, TrajectoryKind, TrajectoryStatus } from '../optim/session';
import {
  optimizerOf,
  unitSettingOf,
  matchBonusOf,
  coinSettingOf,
  inkWeightOf,
} from '../configReaders';
import type {
  AggregationUnitSetting,
  CoincidenceSetting,
  OptimizerSetting,
} from './prefs';
import { listSerialized, deserialize, clearResults } from './store';
import { openDb, req, txDone } from './idb';

const DB_NAME = 'diagram-evolver';
const DB_VERSION = 1;
const RUNS = 'runs';
const BODIES = 'runBodies';

// ---------------------------------------------------------------------------------------------
// Record shapes
// ---------------------------------------------------------------------------------------------

/** The list-view record ('runs' store): everything the library rows/filters need, nothing more. */
export interface RunSummary {
  /** The dedup key (see dedupKey) — identical reruns collide here. */
  id: string;
  /** Wall-clock ms at capture (date sort; the one non-reproducible field). */
  archivedAt: number;
  figureSeed: number;
  dataSeed: number;
  /** The optimizer the run ACTUALLY used (from the stamped snapshot; app state at capture). */
  optimizer: OptimizerSetting;
  /** The LIVE per-trajectory step cap at completion — NOT in the snapshot (live setter). */
  maxSteps: number;
  /** The LIVE convergence strictness at completion — NOT in the snapshot (live setter). */
  plateauRelEps: number;
  aggregationUnit: AggregationUnitSetting;
  matchBonus: boolean;
  coincidence: CoincidenceSetting;
  inkedFractionWeight: number;
  /** Canonical sorted disabled-carrier ids (facet + part of the dedup key). */
  disabledCarriers: string[];
  bestTotal: number;
  converged: boolean;
  convergedByCap: boolean;
  /** SESSION step() calls at completion (content guard in the dedup key). */
  steps: number;
  endpointCount: number;
  starred: boolean;
  /** The best endpoint's figure — the thumbnail, without touching the body. */
  bestFigure: Float64Array;
}

/** One trajectory endpoint. figure + exactTotal only — the Breakdown is recomputable. */
export interface EndpointRecord {
  id: number;
  kind: TrajectoryKind;
  status: TrajectoryStatus;
  steps: number;
  exactTotal: number;
  figure: Float64Array;
}

/** The heavy remainder ('runBodies' store), 1:1 with RunSummary by id. */
export interface RunBody {
  id: string;
  configSnapshot: Config;
  data: { labels: string[]; values: Float64Array; seed: number };
  topCarriers: Record<string, string>;
  /** The best endpoint's full Breakdown — the headline a loaded run displays instantly. */
  bestScore: Breakdown;
  endpoints: EndpointRecord[];
}

export interface ArchivedRun {
  summary: RunSummary;
  body: RunBody;
}

// ---------------------------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------------------------

type Facets = Omit<RunSummary, 'id' | 'archivedAt' | 'starred' | 'bestFigure'>;

/** The dedup key: run identity + content guards, readable on purpose (greppable in exports;
 *  no hash collisions to reason about). Numbers via toString() — exact shortest round-trip. */
export function dedupKey(s: Facets): string {
  return [
    'lib1',
    `f:${s.figureSeed}`,
    `d:${s.dataSeed}`,
    `o:${s.optimizer}`,
    `ms:${s.maxSteps}`,
    `eps:${s.plateauRelEps}`,
    `u:${s.aggregationUnit}`,
    `mb:${s.matchBonus ? 1 : 0}`,
    `c:${s.coincidence}`,
    `iw:${s.inkedFractionWeight}`,
    `dis:${[...s.disabledCarriers].sort().join(',')}`,
    `n:${s.endpointCount}`,
    `st:${s.steps}`,
    `bt:${s.bestTotal}`,
  ].join('|');
}

/** What the app hands the archive at a done-edge: the session's best-headline result, every
 *  endpoint, and the live-setter values the snapshot cannot carry. */
export interface CaptureInput {
  result: SessionResult;
  endpoints: EndpointRecord[];
  maxSteps: number;
  plateauRelEps: number;
  archivedAt: number;
}

/** Build the archive record. Facets are read from the snapshot through configReaders (the score
 *  panel's own vocabulary); everything is cloned on the way in — the record can never alias live
 *  session state. */
export function captureRun(input: CaptureInput): ArchivedRun {
  const r = input.result;
  const cfg = r.configSnapshot;
  const facets: Facets = {
    figureSeed: r.figureSeed,
    dataSeed: r.dataSeed,
    optimizer: optimizerOf(cfg),
    maxSteps: input.maxSteps,
    plateauRelEps: input.plateauRelEps,
    aggregationUnit: unitSettingOf(cfg),
    matchBonus: matchBonusOf(cfg),
    coincidence: coinSettingOf(cfg),
    inkedFractionWeight: inkWeightOf(cfg),
    disabledCarriers: [...(cfg?.carriers?.disabled ?? [])].sort(),
    bestTotal: r.score.total,
    converged: r.converged,
    convergedByCap: r.convergedByCap,
    steps: r.steps,
    endpointCount: input.endpoints.length,
  };
  const id = dedupKey(facets);
  return {
    summary: {
      id,
      archivedAt: input.archivedAt,
      starred: false,
      bestFigure: Float64Array.from(r.figure),
      ...facets,
    },
    body: {
      id,
      configSnapshot: JSON.parse(JSON.stringify(cfg)) as Config,
      data: {
        labels: [...r.data.labels],
        values: Float64Array.from(r.data.values),
        seed: r.data.seed,
      },
      topCarriers: { ...r.topCarriers },
      bestScore: JSON.parse(JSON.stringify(r.score)) as Breakdown,
      endpoints: input.endpoints.map((e) => ({ ...e, figure: Float64Array.from(e.figure) })),
    },
  };
}

/** An archived run as the review-mode SessionResult the app's `loaded` path displays — the best
 *  endpoint under the run's OWN snapshot (GUI-reproducibility). */
export function toLoadedResult(run: ArchivedRun): SessionResult {
  return {
    figureSeed: run.summary.figureSeed,
    dataSeed: run.summary.dataSeed,
    figure: Float64Array.from(run.summary.bestFigure),
    data: {
      labels: [...run.body.data.labels],
      values: Float64Array.from(run.body.data.values),
      seed: run.body.data.seed,
    },
    topCarriers: { ...run.body.topCarriers },
    score: JSON.parse(JSON.stringify(run.body.bestScore)) as Breakdown,
    converged: run.summary.converged,
    convergedByCap: run.summary.convergedByCap,
    steps: run.summary.steps,
    configSnapshot: JSON.parse(JSON.stringify(run.body.configSnapshot)) as Config,
  };
}

// ---------------------------------------------------------------------------------------------
// The store contract
// ---------------------------------------------------------------------------------------------

export interface PutOutcome {
  outcome: 'inserted' | 'existing';
  id: string;
}

export interface ImportOutcome {
  added: number;
  /** Collisions where the incoming star turned an unstarred record on (star intent is additive). */
  starredMerged: number;
  /** Collisions with nothing to merge — the record already existed as-is. */
  skipped: number;
  /** Entries (or the whole envelope) that failed validation; existing records untouched. */
  rejected: number;
}

export interface ArchiveStore {
  /** All summaries, archivedAt ascending (id tiebreak — deterministic order). */
  list(): Promise<RunSummary[]>;
  get(id: string): Promise<ArchivedRun | null>;
  /** Insert with dedup: an existing id wins wholesale (its archivedAt/starred survive). */
  put(run: ArchivedRun): Promise<PutOutcome>;
  /** Unknown id is a no-op, never a throw. */
  setStarred(id: string, on: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  exportAll(): Promise<LibraryExportV1>;
  importAll(raw: unknown): Promise<ImportOutcome>;
}

// ---------------------------------------------------------------------------------------------
// Cloning (explicit — jsdom has no structuredClone; records must never alias caller state)
// ---------------------------------------------------------------------------------------------

function cloneSummary(s: RunSummary): RunSummary {
  return { ...s, disabledCarriers: [...s.disabledCarriers], bestFigure: Float64Array.from(s.bestFigure) };
}

function cloneRun(r: ArchivedRun): ArchivedRun {
  return {
    summary: cloneSummary(r.summary),
    body: {
      id: r.body.id,
      configSnapshot: JSON.parse(JSON.stringify(r.body.configSnapshot)) as Config,
      data: {
        labels: [...r.body.data.labels],
        values: Float64Array.from(r.body.data.values),
        seed: r.body.data.seed,
      },
      topCarriers: { ...r.body.topCarriers },
      bestScore: JSON.parse(JSON.stringify(r.body.bestScore)) as Breakdown,
      endpoints: r.body.endpoints.map((e) => ({ ...e, figure: Float64Array.from(e.figure) })),
    },
  };
}

const byArchivedAt = (a: RunSummary, b: RunSummary): number =>
  a.archivedAt - b.archivedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// In-memory implementation — the degradation fallback AND the test fake (same conformance suite)
// ---------------------------------------------------------------------------------------------

export function memoryArchive(): ArchiveStore {
  const runs = new Map<string, ArchivedRun>();
  const store: ArchiveStore = {
    list: () => Promise.resolve([...runs.values()].map((r) => cloneSummary(r.summary)).sort(byArchivedAt)),
    get: (id) => {
      const r = runs.get(id);
      return Promise.resolve(r ? cloneRun(r) : null);
    },
    put: (run) => {
      if (runs.has(run.summary.id)) return Promise.resolve({ outcome: 'existing' as const, id: run.summary.id });
      runs.set(run.summary.id, cloneRun(run));
      return Promise.resolve({ outcome: 'inserted' as const, id: run.summary.id });
    },
    setStarred: (id, on) => {
      const r = runs.get(id);
      if (r) r.summary.starred = on;
      return Promise.resolve();
    },
    remove: (id) => {
      runs.delete(id);
      return Promise.resolve();
    },
    exportAll: () => exportFrom(store),
    importAll: (raw) => importInto(store, raw),
  };
  return store;
}

// ---------------------------------------------------------------------------------------------
// IndexedDB implementation
// ---------------------------------------------------------------------------------------------

let persistRequested = false;
/** Ask the browser to protect our origin's storage from eviction — once, after the archive has
 *  something worth protecting (never a first-visit permission prompt). Fire-and-forget. */
function requestPersistence(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    /* unavailable — nothing to do */
  }
}

/** The production archive: IndexedDB when usable, silently the in-memory store when not. The
 *  facade is synchronous (startApp's default parameter); every method awaits the open. */
export function openArchive(): ArchiveStore {
  const fallback = memoryArchive();
  const ready = openDb(DB_NAME, DB_VERSION, (db) => {
    db.createObjectStore(RUNS, { keyPath: 'id' });
    db.createObjectStore(BODIES, { keyPath: 'id' });
  });
  const store: ArchiveStore = {
    async list() {
      const db = await ready;
      if (!db) return fallback.list();
      const tx = db.transaction([RUNS], 'readonly');
      const all = (await req(tx.objectStore(RUNS).getAll())) as RunSummary[];
      return all.sort(byArchivedAt);
    },
    async get(id) {
      const db = await ready;
      if (!db) return fallback.get(id);
      const tx = db.transaction([RUNS, BODIES], 'readonly');
      const summary = (await req(tx.objectStore(RUNS).get(id))) as RunSummary | undefined;
      const body = (await req(tx.objectStore(BODIES).get(id))) as RunBody | undefined;
      return summary && body ? { summary, body } : null;
    },
    async put(run) {
      const db = await ready;
      if (!db) return fallback.put(run);
      const tx = db.transaction([RUNS, BODIES], 'readwrite');
      try {
        // `add` (not `put`) is the dedup: a key collision rejects with ConstraintError and
        // ABORTS the transaction — the body write below rolls back with it (atomic pair).
        await req(tx.objectStore(RUNS).add(run.summary));
        await req(tx.objectStore(BODIES).put(run.body));
        await txDone(tx);
      } catch (e) {
        if ((e as DOMException | null)?.name === 'ConstraintError') {
          return { outcome: 'existing', id: run.summary.id };
        }
        throw e; // quota etc. — the caller decides (the app swallows; tests assert)
      }
      requestPersistence();
      return { outcome: 'inserted', id: run.summary.id };
    },
    async setStarred(id, on) {
      const db = await ready;
      if (!db) return fallback.setStarred(id, on);
      const tx = db.transaction([RUNS], 'readwrite');
      const summary = (await req(tx.objectStore(RUNS).get(id))) as RunSummary | undefined;
      if (!summary) return; // unknown id: no-op
      summary.starred = on;
      await req(tx.objectStore(RUNS).put(summary));
      await txDone(tx);
    },
    async remove(id) {
      const db = await ready;
      if (!db) return fallback.remove(id);
      const tx = db.transaction([RUNS, BODIES], 'readwrite');
      await req(tx.objectStore(RUNS).delete(id));
      await req(tx.objectStore(BODIES).delete(id));
      await txDone(tx);
    },
    exportAll: () => exportFrom(store),
    importAll: (raw) => importInto(store, raw),
  };
  return store;
}

// ---------------------------------------------------------------------------------------------
// JSON export / import (backup + cross-machine transfer)
// ---------------------------------------------------------------------------------------------

export interface SerializedArchivedRun {
  summary: Omit<RunSummary, 'bestFigure'> & { bestFigure: number[] };
  body: {
    id: string;
    configSnapshot: Config;
    data: { labels: string[]; values: number[]; seed: number };
    topCarriers: Record<string, string>;
    bestScore: Breakdown;
    endpoints: (Omit<EndpointRecord, 'figure'> & { figure: number[] })[];
  };
}

export interface LibraryExportV1 {
  kind: 'diagram-evolver-library';
  version: 1;
  exportedAt: number;
  runs: SerializedArchivedRun[];
}

export function serializeLibrary(x: LibraryExportV1): string {
  return JSON.stringify(x);
}

function serializeRun(r: ArchivedRun): SerializedArchivedRun {
  return {
    summary: {
      ...r.summary,
      disabledCarriers: [...r.summary.disabledCarriers],
      bestFigure: Array.from(r.summary.bestFigure),
    },
    body: {
      id: r.body.id,
      configSnapshot: JSON.parse(JSON.stringify(r.body.configSnapshot)) as Config,
      data: {
        labels: [...r.body.data.labels],
        values: Array.from(r.body.data.values),
        seed: r.body.data.seed,
      },
      topCarriers: { ...r.body.topCarriers },
      bestScore: JSON.parse(JSON.stringify(r.body.bestScore)) as Breakdown,
      endpoints: r.body.endpoints.map((e) => ({ ...e, figure: Array.from(e.figure) })),
    },
  };
}

async function exportFrom(store: Pick<ArchiveStore, 'list' | 'get'>): Promise<LibraryExportV1> {
  const summaries = await store.list();
  const runs: SerializedArchivedRun[] = [];
  for (const s of summaries) {
    const full = await store.get(s.id);
    if (full) runs.push(serializeRun(full));
  }
  return { kind: 'diagram-evolver-library', version: 1, exportedAt: Date.now(), runs };
}

// --- import validation (parseImport rigor: never trust a file) -------------------------------

const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStringArray = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((s) => typeof s === 'string');

function asFigure(xs: unknown): Float64Array | null {
  return Array.isArray(xs) && xs.length === config.N_PARAMS && xs.every(isFiniteNum)
    ? Float64Array.from(xs as number[])
    : null;
}

const TRAJ_STATUSES: readonly string[] = ['running', 'plateaued', 'capped'];
const TRAJ_KINDS: readonly string[] = ['initial', 'restart-fresh', 'restart-mutant'];

function parseEndpoint(raw: unknown): EndpointRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const figure = asFigure(e.figure);
  if (
    !figure ||
    !isFiniteNum(e.id) ||
    !isFiniteNum(e.steps) ||
    !isFiniteNum(e.exactTotal) ||
    typeof e.status !== 'string' ||
    !TRAJ_STATUSES.includes(e.status) ||
    typeof e.kind !== 'string' ||
    !TRAJ_KINDS.includes(e.kind)
  ) {
    return null;
  }
  return {
    id: e.id,
    kind: e.kind as TrajectoryKind,
    status: e.status as TrajectoryStatus,
    steps: e.steps,
    exactTotal: e.exactTotal,
    figure,
  };
}

/** Validate one serialized run and rebuild it as a fresh ArchivedRun. The claimed id is IGNORED
 *  and the dedup key recomputed; snapshot-derived facets are re-read from the snapshot itself
 *  (self-describing depth — a tampered facet cannot disagree with the objective that scored the
 *  run). Only the fields a snapshot cannot carry (live caps, steps, flags, archivedAt, starred)
 *  are taken from the claimed summary, each validated. Returns null on ANY violation. */
function parseSerializedRun(raw: unknown): ArchivedRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { summary?: unknown; body?: unknown };
  if (!o.summary || typeof o.summary !== 'object' || !o.body || typeof o.body !== 'object') return null;
  const s = o.summary as Record<string, unknown>;
  const b = o.body as Record<string, unknown>;

  const bestFigure = asFigure(s.bestFigure);
  if (
    !bestFigure ||
    !isFiniteNum(s.figureSeed) ||
    !isFiniteNum(s.dataSeed) ||
    !isFiniteNum(s.maxSteps) ||
    !isFiniteNum(s.plateauRelEps) ||
    !isFiniteNum(s.steps) ||
    !isFiniteNum(s.archivedAt) ||
    typeof s.converged !== 'boolean' ||
    typeof s.convergedByCap !== 'boolean' ||
    typeof s.starred !== 'boolean'
  ) {
    return null;
  }

  if (!b.configSnapshot || typeof b.configSnapshot !== 'object') return null;
  const cfg = b.configSnapshot as Config;
  const bestScore = b.bestScore as Breakdown | undefined;
  if (!bestScore || typeof bestScore !== 'object' || !isFiniteNum(bestScore.total)) return null;
  if (!b.topCarriers || typeof b.topCarriers !== 'object') return null;

  const data = b.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return null;
  if (!isStringArray(data.labels) || data.labels.length === 0) return null;
  if (
    !Array.isArray(data.values) ||
    data.values.length !== data.labels.length ||
    !data.values.every(isFiniteNum) ||
    !isFiniteNum(data.seed)
  ) {
    return null;
  }

  if (!Array.isArray(b.endpoints) || b.endpoints.length === 0) return null;
  const endpoints: EndpointRecord[] = [];
  for (const e of b.endpoints) {
    const parsed = parseEndpoint(e);
    if (!parsed) return null;
    endpoints.push(parsed);
  }

  const facets: Facets = {
    figureSeed: s.figureSeed,
    dataSeed: s.dataSeed,
    optimizer: optimizerOf(cfg),
    maxSteps: s.maxSteps,
    plateauRelEps: s.plateauRelEps,
    aggregationUnit: unitSettingOf(cfg),
    matchBonus: matchBonusOf(cfg),
    coincidence: coinSettingOf(cfg),
    inkedFractionWeight: inkWeightOf(cfg),
    disabledCarriers: isStringArray(cfg?.carriers?.disabled) ? [...cfg.carriers.disabled].sort() : [],
    bestTotal: bestScore.total,
    converged: s.converged,
    convergedByCap: s.convergedByCap,
    steps: s.steps,
    endpointCount: endpoints.length,
  };
  const id = dedupKey(facets);
  return {
    summary: { id, archivedAt: s.archivedAt, starred: s.starred, bestFigure, ...facets },
    body: {
      id,
      configSnapshot: JSON.parse(JSON.stringify(cfg)) as Config,
      data: {
        labels: [...data.labels],
        values: Float64Array.from(data.values as number[]),
        seed: data.seed,
      },
      topCarriers: { ...(b.topCarriers as Record<string, string>) },
      bestScore: JSON.parse(JSON.stringify(bestScore)) as Breakdown,
      endpoints,
    },
  };
}

function parseEnvelope(raw: unknown): unknown[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.kind !== 'diagram-evolver-library' || o.version !== 1 || !Array.isArray(o.runs)) return null;
  return o.runs;
}

async function importInto(store: ArchiveStore, raw: unknown): Promise<ImportOutcome> {
  const entries = parseEnvelope(raw);
  if (entries === null) return { added: 0, starredMerged: 0, skipped: 0, rejected: 1 };
  const out: ImportOutcome = { added: 0, starredMerged: 0, skipped: 0, rejected: 0 };
  for (const entry of entries) {
    const run = parseSerializedRun(entry);
    if (!run) {
      out.rejected++;
      continue;
    }
    const res = await store.put(run);
    if (res.outcome === 'inserted') {
      out.added++;
      continue;
    }
    if (run.summary.starred) {
      const cur = await store.get(res.id);
      if (cur && !cur.summary.starred) {
        await store.setStarred(res.id, true);
        out.starredMerged++;
        continue;
      }
    }
    out.skipped++;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Legacy migration (pre-library manual saves in localStorage 'diagram-evolver:results')
// ---------------------------------------------------------------------------------------------

/** Move every legacy manual save into the archive as a STARRED single-endpoint record (a manual
 *  save was a deliberate act — exactly what the star now means). localStorage is cleared ONLY
 *  after every record landed; on any failure the legacy data is retained and the next attempt's
 *  dedup keys absorb the replay. archivedAt is spaced 1ms apart ending at `now` so date order
 *  preserves save order. Returns the number of records actually inserted. */
export async function migrateLegacySaves(archive: ArchiveStore, now: number = Date.now()): Promise<number> {
  const legacy = listSerialized();
  if (legacy.length === 0) return 0;
  let added = 0;
  for (const [i, entry] of legacy.entries()) {
    let run: ArchivedRun;
    try {
      const r = deserialize(entry);
      if (r.figure.length !== config.N_PARAMS || !Number.isFinite(r.score?.total)) continue;
      run = captureRun({
        result: r,
        endpoints: [
          {
            id: 0,
            kind: 'initial',
            status: r.convergedByCap ? 'capped' : 'plateaued',
            steps: r.steps,
            exactTotal: r.score.total,
            figure: r.figure,
          },
        ],
        // The snapshot's construction-time values are the best record a legacy save carries.
        maxSteps: r.configSnapshot?.converge?.maxSteps ?? 0,
        plateauRelEps: r.configSnapshot?.converge?.plateauRelEps ?? 0,
        archivedAt: now - (legacy.length - 1 - i),
      });
    } catch {
      continue; // one garbage legacy entry must not block the rest
    }
    run.summary.starred = true;
    const res = await archive.put(run);
    if (res.outcome === 'inserted') added++;
  }
  clearResults(); // delete-after-commit: reached only when every put resolved
  return added;
}
