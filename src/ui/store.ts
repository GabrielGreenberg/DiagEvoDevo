// src/ui/store.ts
//
// A ~20-line observable store — the "tiny store" ARCHITECTURE.md calls for (no framework). It holds
// VIEW state (the current Session, editable seeds, run mode, the live maxSteps cap); the Session owns
// the heavy optimizer state. Panels subscribe and re-render on notify; the rAF loop bumps `tick`.

import type { SessionResult } from '../optim/session';
import type { RunSummary } from '../persistence/archive';
import type {
  AggregationUnitSetting,
  CoincidenceSetting,
  InkedFractionSetting,
  OptimizerSetting,
} from '../persistence/prefs';
import type { LibraryFilter, LibrarySort } from './libraryPanel';
import type { SessionApi } from './sessionApi';

export type RunMode = 'idle' | 'running' | 'paused' | 'done';

export interface AppState {
  session: SessionApi;
  figureSeed: number;
  dataSeed: number;
  mode: RunMode;
  tick: number; // frame counter; bumping it forces a re-render
  /** STICKY selection: the stable trajectory id shown on the main canvas + score panel. Changes
   *  ONLY on a user thumbnail click (or session reset → first trajectory). Never auto-switches —
   *  not on overtake, not on finish, not on slot restart (spec: sticky selection). May also be
   *  the sentinel REFERENCE_ID (−1, src/ui/reference.ts): the gallery's reference-bars cell —
   *  selectable like any thumbnail, but never Save-able and never the default. */
  selectedId: number;
  /** The live per-trajectory step cap (session.setMaxSteps). UI state so it PERSISTS across
   *  Reset / new-seed within this app instance (spec: maxSteps control). */
  maxSteps: number;
  /** The live convergence strictness (session.setPlateauRelEps): the relative score spread below
   *  which a trajectory plateaus. Persists exactly like maxSteps (spec: plateau-eps control). */
  plateauRelEps: number;
  /** The PENDING disabled-readings set (canonical distinct-carrier ids). Persists like maxSteps
   *  (prefs) but — unlike the live knobs above — applies only at the NEXT session (Reset / new
   *  seed): sessions snapshot their cfg at construction (spec: carrier toggles). */
  disabledCarriers: readonly string[];
  /** PENDING reinforcement controls (prefs-backed, next-session, same pattern as
   *  disabledCarriers): matchBonus → cfg.aggregation.matchBonus (independent doubling credited);
   *  coincidence → cfg.bonuses.coincidence {weight, mode}: 'off' ⇒ weight 0 (the term vanishes),
   *  'weak'/'strong' ⇒ the config default weight with that mode (arranged equality, CONCEPT §7). */
  matchBonus: boolean;
  coincidence: CoincidenceSetting;
  /** PENDING look-based scoring controls (prefs-backed, next-session, same pattern):
   *  aggregationUnit → cfg.aggregation.unit (what a relation's multiplicity counts — 'carriers'
   *  is the certified v2 objective, 'looks' the look collapse, CONCEPT §7); inkedFraction →
   *  cfg.bonuses.inkedFraction.weight: 'on' ⇒ the config weight verbatim (registered default 0),
   *  'off' ⇒ weight 0 (the self-demonstration term vanishes). */
  aggregationUnit: AggregationUnitSetting;
  inkedFraction: InkedFractionSetting;
  /** PENDING optimizer layer (prefs-backed, next-session, same pattern): which SessionFactory
   *  the next Reset / new seed constructs — 'multistart' (certified session.ts) or 'basinhop'
   *  (hopSession.ts chains). The LIVE layer is read off the session instance itself. */
  optimizer: OptimizerSetting;
  loaded: SessionResult | null; // a loaded saved result being reviewed (overrides the live figure)
  /** The run LIBRARY (persistence/archive): every archived run's summary, archivedAt ascending.
   *  Refreshed after each archive mutation (auto-capture, star, import); the library panel and
   *  the Star button render from THIS, never from the archive directly. */
  library: readonly RunSummary[];
  /** The archive record id of the CURRENT session's completed run — set when the done-edge
   *  capture lands (async), reset to null by newSession. The Star button targets it; null (still
   *  running, or the write is in flight / failed) keeps Star disabled. */
  archivedRunId: string | null;
  /** Library VIEW state (facet filters + sort) — store-resident like selectedId, so panel
   *  re-renders are pure functions of AppState. */
  libraryFilter: LibraryFilter;
  librarySort: LibrarySort;
}

export interface Store {
  get(): Readonly<AppState>;
  set(patch: Partial<AppState>): void;
  subscribe(fn: (s: Readonly<AppState>) => void): () => void;
}

export function createStore(initial: AppState): Store {
  let state = initial;
  const listeners = new Set<(s: Readonly<AppState>) => void>();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const fn of listeners) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
