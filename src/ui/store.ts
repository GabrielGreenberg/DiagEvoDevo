// src/ui/store.ts
//
// A ~20-line observable store — the "tiny store" ARCHITECTURE.md calls for (no framework). It holds
// VIEW state (the current Session, editable seeds, run mode, the live maxSteps cap); the Session owns
// the heavy optimizer state. Panels subscribe and re-render on notify; the rAF loop bumps `tick`.

import type { SessionResult } from '../optim/session';
import type { RunSummary } from '../persistence/archive';
import type { OptimizerSetting } from '../persistence/prefs';
import type { ScoringValues } from '../scoringOptions';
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
  /** PENDING scoring values (src/scoringOptions.ts; prefs-backed, next-session, same pattern as
   *  disabledCarriers): every user-facing scoring choice, composed into the next session's cfg by
   *  applyScoringValues. The LIVE values are read back from session.cfg, never stored here. */
  scoring: ScoringValues;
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
