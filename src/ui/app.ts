// src/ui/app.ts
//
// Wires the store, the panels, and the Session (via the SESSION API CONTRACT in ./sessionApi —
// the ONLY optimizer surface the UI touches) to requestAnimationFrame. Split of cadences:
//   • canvas + gallery + score panel re-render EVERY frame (the figures move continuously),
//   • data panel + controls re-render only on STRUCTURAL changes (new seed, mode) via store notify.
//
// Display policy (UI feedback pass):
//   • STICKY SELECTION — the main canvas and score panel show ONE trajectory, chosen by stable id.
//     Default: the session's first trajectory. It changes ONLY on a thumbnail click; it never
//     auto-switches (not on overtake, not on finish, not on slot restart). session.best() is NOT
//     on the display path; the gallery's subtle "best" marker may move, the selection may not.
//   • PERSISTENT RESULTS — when the session reaches 'done' nothing is cleared or replaced; the
//     canvas, score panel, gallery, and captions freeze as they ended until Reset / new seed.
//   • PERSISTENT maxSteps AND plateauRelEps — both live in localStorage (persistence/prefs):
//     stored value > config default, surviving Reset, new seeds, and page reloads.
//   • CARRIER TOGGLES (readings strip) — the pending disabled set persists in prefs like maxSteps
//     but applies at the NEXT session only: newSession composes {...config, carriers: {disabled}}
//     for session construction, while the panel/chips read the LIVE objective from the SESSION's
//     snapshotted cfg, so the display never lies about the running objective.
//   • REINFORCEMENT CONTROLS (reinforcement mini-panel) — "matches" (aggregation.matchBonus,
//     a toggle) and the coincidence 3-state selector (off ⇒ weight 0; weak/strong ⇒ the config
//     default weight with that bonuses.coincidence.mode — CONCEPT §7). Exactly the carrier-toggle
//     pattern: persisted immediately (prefs, with legacy-boolean migration), composed into the
//     NEXT session's cfg, live values read back from session.cfg (pending chips + hint while
//     they differ).
//   • LOOK-BASED CONTROLS (same panel, same pattern — the 2026-07-20 optionality mandate):
//     the aggregation-unit selector carriers|looks (aggregation.unit — what a relation's
//     multiplicity counts) and the inked-fraction off/on pair ('on' ⇒ the config weight
//     verbatim, registered default 0; 'off' ⇒ weight 0). The score panel names the objective a
//     breakdown actually ran ("(looks)" + effective looks; the inked-fraction bonus row) through
//     defensive readers that let STALE persisted snapshots read as the certified defaults.
//   • REFERENCE CELL (config.ui.showReferenceBars) — a permanent benchmark FIRST in the gallery:
//     the golden bars of the session's dataset, scored ONCE per session under the SESSION's
//     snapshotted cfg (so toggles/knobs apply) and rebuilt on Reset / new seeds. Selectable via
//     the sentinel REFERENCE_ID; never the default selection, never Save-able, never the ★ best.
//   • Save persists the SELECTED trajectory (result(selectedId)), i.e. what the user is looking at.

import { config, type Config } from '../config';
import {
  coinWeightOf,
  coinModeOf,
  coinSettingOf,
  unitSettingOf,
  unitOf,
  matchBonusOf,
  looksResidueOf,
  inkWeightOf,
  inkWeightFor,
  inkSettingOf,
} from '../configReaders';
import { seedToDataSet } from '../core/data';
import { scoreExact } from '../core/score';
import { frameFromConfig } from '../core/frame';
import { canonicalDisabledIds } from '../core/measurements/registry';
import { createSession } from '../optim/session';
import { createHopSession, HopSession } from '../optim/hopSession';
import { parseImport } from '../persistence/store';
import {
  openArchive,
  captureRun,
  toLoadedResult,
  migrateLegacySaves,
  serializeLibrary,
  type ArchiveStore,
  type EndpointRecord,
} from '../persistence/archive';
import {
  loadMaxSteps,
  saveMaxSteps,
  loadPlateauRelEps,
  savePlateauRelEps,
  loadDisabledCarriers,
  saveDisabledCarriers,
  loadMatchBonus,
  saveMatchBonus,
  loadCoincidence,
  saveCoincidence,
  loadAggregationUnit,
  saveAggregationUnit,
  loadInkedFraction,
  saveInkedFraction,
  loadOptimizer,
  saveOptimizer,
  type AggregationUnitSetting,
  type CoincidenceSetting,
  type InkedFractionSetting,
  type OptimizerSetting,
} from '../persistence/prefs';
import { createStore, type AppState } from './store';
import { buildReference, REFERENCE_ID, type ReferenceView } from './reference';
import type { SessionApi, SessionFactory } from './sessionApi';
import { createViewport, updateViewport, renderCanvas, type Viewport } from './canvas';
import { createTrajStripState, renderTrajStrip } from './trajStrip';
import { renderDataPanel } from './dataPanel';
import { renderScorePanel } from './scorePanel';
import { mountControls, updateControls, type ControlCallbacks } from './controls';
import { mountCarrierStrip, updateCarrierStrip } from './carrierStrip';
import { mountReadingsDiagram } from './readingsDiagram';
import { mountReinforcement, updateReinforcement } from './reinforcement';
import { mountOptimizerPod, updateOptimizerPod } from './optimizerPod';
import { mountGlossary } from './glossary';
import { mountLibrary, updateLibrary, defaultLibraryFilter } from './libraryPanel';

const randomSeed = (): number => Math.floor(Math.random() * 1_000_000) + 1;

// The production factory: src/optim/session implements the contract — the Session class satisfies
// SessionApi structurally, no cast needed.
const defaultFactory: SessionFactory = (figureSeed, dataSeed, cfg) =>
  createSession(figureSeed, dataSeed, cfg);

/** The pending toggle state a session cfg is composed from (store fields, prefs-backed). */
interface PendingToggles {
  disabledCarriers: readonly string[];
  matchBonus: boolean;
  coincidence: CoincidenceSetting;
  aggregationUnit: AggregationUnitSetting;
  inkedFraction: InkedFractionSetting;
  optimizer: OptimizerSetting;
}

/** The per-session config: base config plus the pending carrier + reinforcement toggles
 *  (sessions snapshot it at construction). The coincidence setting maps to {weight, mode}:
 *  'off' ⇒ weight 0 (the core skips the term entirely; the mode is then irrelevant and keeps the
 *  config default), 'weak'/'strong' ⇒ the config default weight with that mode (CONCEPT §7).
 *  The look-based controls map likewise: aggregationUnit → aggregation.unit verbatim, and the
 *  inked-fraction setting → bonuses.inkedFraction.weight via inkWeightFor. */
function sessionCfg(t: PendingToggles): Config {
  return {
    ...config,
    // Stamp the ACTUAL optimizer (run-library pass, 2026-08-05): the factory choice used to live
    // only in app state, so every configSnapshot carried the config default — a lie in saved
    // memos and archive records. Score-inert: nothing in core/optim reads cfg.optimizer.
    optimizer: t.optimizer,
    carriers: { disabled: [...t.disabledCarriers] },
    aggregation: { ...config.aggregation, matchBonus: t.matchBonus, unit: t.aggregationUnit },
    bonuses: {
      ...config.bonuses,
      coincidence: {
        ...config.bonuses.coincidence,
        weight: t.coincidence === 'off' ? 0 : config.bonuses.coincidence.weight,
        mode: t.coincidence === 'off' ? config.bonuses.coincidence.mode : t.coincidence,
      },
      inkedFraction: {
        ...config.bonuses.inkedFraction,
        weight: inkWeightFor(t.inkedFraction),
      },
    },
  };
}

export function startApp(
  root: HTMLElement,
  makeSession: SessionFactory = defaultFactory,
  makeHopSession: SessionFactory = createHopSession,
  archive: ArchiveStore = openArchive(),
): void {
  root.innerHTML = `
    <header class="topbar">
      <div class="title">Diagram Evolver <span class="muted">— random segments → a faithful diagram, by score alone</span></div>
      <div class="controls" id="controls"></div>
    </header>
    <main class="main">
      <section class="figpane">
        <canvas id="figcanvas"></canvas>
        <div class="trajstrip" id="trajstrip"></div>
        <div class="caption muted" id="figcaption"></div>
      </section>
      <aside class="sidepane">
        <div class="panel datapanel" id="datapanel"></div>
        <div class="panel readingspanel" id="readingspanel"></div>
        <div class="panel reinforcepanel" id="reinforcepanel"></div>
        <div class="panel optimizerpanel" id="optimizerpanel"></div>
        <div class="panel glossarypanel" id="glossarypanel"></div>
        <div class="panel scorepanel" id="scorepanel"></div>
        <div class="panel librarypanel" id="librarypanel"></div>
      </aside>
    </main>`;

  const canvas = root.querySelector('#figcanvas') as HTMLCanvasElement;
  const stripRoot = root.querySelector('#trajstrip') as HTMLElement;
  const controlsRoot = root.querySelector('#controls') as HTMLElement;
  const dataRoot = root.querySelector('#datapanel') as HTMLElement;
  const readingsRoot = root.querySelector('#readingspanel') as HTMLElement;
  const reinforceRoot = root.querySelector('#reinforcepanel') as HTMLElement;
  const optimizerRoot = root.querySelector('#optimizerpanel') as HTMLElement;
  const glossaryRoot = root.querySelector('#glossarypanel') as HTMLElement;
  const scoreRoot = root.querySelector('#scorepanel') as HTMLElement;
  const libraryRoot = root.querySelector('#librarypanel') as HTMLElement;
  const caption = root.querySelector('#figcaption') as HTMLElement;

  // per-run render state: the fixed main viewport + the gallery's per-trajectory viewports
  let mainView: Viewport = createViewport();
  let stripState = createTrajStripState();
  let liveData = seedToDataSet(config.seeds.data); // the dataset the live session targets
  const posited = frameFromConfig();

  /** The gallery's REFERENCE cell, built + scored ONCE per session under the SESSION's snapshotted
   *  cfg (never the pending app-level one — same honesty rule as the readings strip). Null when
   *  the display knob is off. Rebuilt wherever a session is (Reset / new seeds). */
  const makeReference = (dataSeed: number, session: SessionApi): ReferenceView | null =>
    config.ui.showReferenceBars ? buildReference(dataSeed, session.cfg) : null;

  // maxSteps / plateauRelEps / disabled-readings / reinforcement precedence: localStorage >
  // config default (the coincidence default is "the config weight is nonzero", i.e. ON).
  const initialMaxSteps = loadMaxSteps() ?? config.converge.maxSteps;
  const initialPlateauRelEps = loadPlateauRelEps() ?? config.converge.plateauRelEps;
  // Canonicalize at the boundary (registry.canonicalDisabledIds): stored/config ids may be
  // merged-away ALIASES (the census filter is lenient) or stale garbage — the strip keys chips by
  // canonical id, so the pending set must be canonical or the chips would lie about the census.
  const initialDisabled = canonicalDisabledIds(loadDisabledCarriers() ?? config.carriers.disabled);
  const initialMatchBonus = loadMatchBonus() ?? config.aggregation.matchBonus;
  // coincidence default = the config's own {weight, mode} read as a setting (weight 0 ⇒ 'off');
  // stored legacy boolean prefs are migrated inside loadCoincidence ('true' → 'weak').
  const initialCoincidence = loadCoincidence() ?? coinSettingOf(config);
  // look-based controls: same precedence — the config's own unit / weight read as settings
  // ('carriers' and — at the registered weight 0 — 'off').
  const initialUnit = loadAggregationUnit() ?? unitSettingOf(config);
  const initialInked =
    loadInkedFraction() ?? (config.bonuses.inkedFraction.weight !== 0 ? 'on' : 'off');
  const initialOptimizer = loadOptimizer() ?? config.optimizer;
  /** The factory for a given optimizer layer: injected multistart factory, or the hop layer.
   *  (Tests inject both; production defaults are createSession / createHopSession.) */
  const factoryFor = (o: OptimizerSetting): SessionFactory =>
    o === 'basinhop' ? makeHopSession : makeSession;
  const initialSession = factoryFor(initialOptimizer)(
    config.seeds.figure,
    config.seeds.data,
    sessionCfg({
      disabledCarriers: initialDisabled,
      matchBonus: initialMatchBonus,
      coincidence: initialCoincidence,
      aggregationUnit: initialUnit,
      inkedFraction: initialInked,
      optimizer: initialOptimizer,
    }),
  );
  if (initialMaxSteps !== config.converge.maxSteps) initialSession.setMaxSteps(initialMaxSteps);
  if (initialPlateauRelEps !== config.converge.plateauRelEps) {
    initialSession.setPlateauRelEps(initialPlateauRelEps);
  }
  let reference = makeReference(config.seeds.data, initialSession);

  const store = createStore({
    session: initialSession,
    figureSeed: config.seeds.figure,
    dataSeed: config.seeds.data,
    mode: 'idle',
    tick: 0,
    maxSteps: initialMaxSteps,
    plateauRelEps: initialPlateauRelEps,
    disabledCarriers: initialDisabled,
    matchBonus: initialMatchBonus,
    coincidence: initialCoincidence,
    aggregationUnit: initialUnit,
    inkedFraction: initialInked,
    optimizer: initialOptimizer,
    selectedId: firstId(initialSession), // sticky selection defaults to the first trajectory
    loaded: null,
    library: [],
    archivedRunId: null,
    libraryFilter: defaultLibraryFilter(),
    librarySort: 'date',
  });

  /** The session's first trajectory (slot 0) — the default sticky selection. */
  function firstId(session: SessionApi): number {
    return session.trajectories()[0]?.id ?? 0;
  }

  /** Fresh session for (possibly new) seeds. This is the ONLY full display clear (explicit Reset /
   *  seed change); maxSteps, plateauRelEps AND the carrier/reinforcement toggles PERSIST across it
   *  (store + localStorage) — this is also where pending toggles finally BITE (snapshotted cfg). */
  function newSession(figureSeed: number, dataSeed: number): void {
    const {
      maxSteps, plateauRelEps, disabledCarriers, matchBonus, coincidence,
      aggregationUnit, inkedFraction, optimizer,
    } = store.get();
    const session = factoryFor(optimizer)(
      figureSeed,
      dataSeed,
      sessionCfg({ disabledCarriers, matchBonus, coincidence, aggregationUnit, inkedFraction, optimizer }),
    );
    session.setMaxSteps(maxSteps);
    session.setPlateauRelEps(plateauRelEps);
    mainView = createViewport();
    stripState = createTrajStripState();
    liveData = seedToDataSet(dataSeed);
    reference = makeReference(dataSeed, session); // rebuilt: new dataset and/or newly-bitten toggles
    store.set({
      session,
      figureSeed,
      dataSeed,
      mode: 'idle',
      selectedId: firstId(session),
      loaded: null,
      archivedRunId: null, // the Star target is per-run; a fresh session has no archived record yet
    });
    renderFrame();
  }

  /** UI mode derived from the session after stepping / cap changes. */
  function modeFor(session: SessionApi, fallback: AppState['mode']): AppState['mode'] {
    return session.status === 'done' ? 'done' : fallback;
  }

  const cb: ControlCallbacks = {
    onNewFigureSeed: () => newSession(randomSeed(), store.get().dataSeed),
    onNewDataSeed: () => newSession(store.get().figureSeed, randomSeed()),
    onEditFigureSeed: (v) => newSession(Math.trunc(v) || 1, store.get().dataSeed),
    onEditDataSeed: (v) => newSession(store.get().figureSeed, Math.trunc(v) || 1),
    onEditMaxSteps: (v) => {
      const s = store.get();
      saveMaxSteps(v); // persist FIRST: the cap survives Reset, new seeds, and reloads
      s.session.setMaxSteps(v); // live: raising un-caps capped trajectories, lowering caps running ones
      // a done session may come back to life when the cap rises; resume paused, not auto-running
      const mode = s.mode === 'done' && s.session.status === 'running' ? 'paused' : modeFor(s.session, s.mode);
      store.set({ maxSteps: v, mode });
    },
    onEditPlateauRelEps: (v) => {
      const s = store.get();
      savePlateauRelEps(v); // persist FIRST: survives Reset, new seeds, and reloads
      // live: running trajectories use the new strictness on their next plateau check; finished
      // endpoints are NEVER retroactively un-converged (session contract), so mode is untouched
      s.session.setPlateauRelEps(v);
      store.set({ plateauRelEps: v });
    },
    onRun: () => {
      const s = store.get();
      if (s.session.status !== 'done') store.set({ mode: 'running', loaded: null });
    },
    onPause: () => store.set({ mode: 'paused' }),
    onStep: () => {
      const s = store.get();
      if (s.loaded || s.session.status === 'done') return;
      s.session.step();
      store.set({ mode: modeFor(s.session, 'paused') });
      renderFrame();
    },
    // Reset = a brand-new session on the SAME seeds (fresh trajectories, fresh viewports)
    onReset: () => newSession(store.get().figureSeed, store.get().dataSeed),
    // ☆ Star: run-scoped favorite on the CURRENT run's archive record (auto-captured at done).
    onToggleStar: () => {
      const id = store.get().archivedRunId;
      if (id !== null) toggleStar(id);
    },
    // "Load file…" (GUI-reproducibility, 2026-07-13): a saved memo displays under its own
    // snapshot; a BARE FIGURE (48 numbers — e.g. a headless basin-hopping champion) is scored
    // under the LIVE session objective and dataset, exactly like the reference cell, so headless
    // results are inspectable — and comparable — inside the app.
    onLoadFile: (text) => {
      const parsed = parseImport(text);
      if (!parsed) return;
      if (parsed.kind === 'memo') {
        store.set({ loaded: parsed.result, mode: 'idle' });
        renderFrame();
        return;
      }
      const s = store.get();
      const cfg = s.session.cfg; // the LIVE objective — same honesty rule as the reference cell
      const breakdown = scoreExact(parsed.figure, liveData, cfg);
      const topCarriers: Record<string, string> = {};
      for (const rel of breakdown.relations) topCarriers[rel.key] = rel.carriers[0]?.id ?? '';
      store.set({
        loaded: {
          figureSeed: -1, // imported: no generating seed (caption says "imported figure")
          dataSeed: s.dataSeed,
          figure: parsed.figure,
          data: liveData,
          topCarriers,
          score: breakdown,
          converged: false,
          convergedByCap: false,
          steps: 0,
          configSnapshot: JSON.parse(JSON.stringify(cfg)) as Config,
        },
        mode: 'idle',
      });
      renderFrame();
    },
  };

  mountControls(controlsRoot, cb);

  // ── RUN LIBRARY (persistence/archive) ──────────────────────────────────────────────────────

  /** Refresh the store's library mirror from the archive (after any archive mutation). */
  const refreshLibrary = async (): Promise<void> => {
    store.set({ library: await archive.list() });
  };

  /** Star/unstar an archived run — one sink for the controls button AND library-row stars. */
  function toggleStar(id: string): void {
    const cur = store.get().library.find((r) => r.id === id);
    if (!cur) return;
    void archive
      .setStarred(id, !cur.starred)
      .then(refreshLibrary)
      .catch(() => {});
  }

  /** Browser download of a JSON text (no-op where blob URLs don't exist, e.g. jsdom). */
  function downloadJson(text: string, filename: string): void {
    if (typeof URL.createObjectURL !== 'function') return;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // AUTO-ARCHIVE: capture on the done-EDGE (mode transitions INTO 'done'), exactly once per
  // completion. One edge detector covers all three routes to 'done' — the rAF loop, a manual
  // Step, and a live cap edit finishing a session — and a revived run (cap raised at done →
  // 'paused' → done again) re-fires with its NEW content; an identical completion collides on
  // the dedup key and leaves the archive unchanged. The capture input is built SYNCHRONOUSLY at
  // the edge (the session could in principle be replaced while the write is in flight); the
  // write is fire-and-forget — persistence must never stall or throw the UI.
  let prevMode: AppState['mode'] = store.get().mode;
  store.subscribe((s) => {
    const isEdge = prevMode !== 'done' && s.mode === 'done' && !s.loaded;
    prevMode = s.mode;
    if (!isEdge) return;
    const endpoints: EndpointRecord[] = s.session.allTrajectories().map((t) => ({
      id: t.id,
      kind: t.kind,
      status: t.status,
      steps: t.steps,
      exactTotal: t.exactTotal,
      figure: Float64Array.from(t.figure), // clone NOW — live slot figures alias session state
    }));
    const run = captureRun({
      result: s.session.result(), // best-headline, selection-independent (reference cell included)
      endpoints,
      maxSteps: s.maxSteps, // the LIVE caps — deliberately not the snapshot's construction values
      plateauRelEps: s.plateauRelEps,
      archivedAt: Date.now(),
    });
    void archive
      .put(run)
      .then(async (r) => {
        // 'inserted' or 'existing' both point Star at the record for THIS run's content
        store.set({ archivedRunId: r.id, library: await archive.list() });
      })
      .catch(() => {});
  });

  // Startup: migrate legacy manual saves (starred; exactly-once — see archive.ts), then mirror
  // the archive into the store. Fire-and-forget; a failed migration retries next startup.
  void (async () => {
    await migrateLegacySaves(archive);
    await refreshLibrary();
  })().catch(() => {});

  mountLibrary(libraryRoot, {
    // Open = the loaded review mode: the run's best endpoint under its OWN stored snapshot
    // (GUI-reproducibility) — exactly how "Load file…" memos display.
    onOpenRun: (id) => {
      void archive
        .get(id)
        .then((run) => {
          if (!run) return;
          store.set({ loaded: toLoadedResult(run), mode: 'idle' });
          renderFrame();
        })
        .catch(() => {});
    },
    onToggleStar: toggleStar,
    onSetFilter: (patch) => store.set({ libraryFilter: { ...store.get().libraryFilter, ...patch } }),
    onSetSort: (sort) => store.set({ librarySort: sort }),
    onExport: () => {
      void archive
        .exportAll()
        .then((x) =>
          downloadJson(
            serializeLibrary(x),
            `diagram-evolver-library-${new Date().toISOString().slice(0, 10)}.json`,
          ),
        )
        .catch(() => {});
    },
    onImportFile: (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return; // not JSON — nothing to import
      }
      void archive
        .importAll(raw)
        .then(refreshLibrary)
        .catch(() => {});
    },
  });

  // READINGS strip: toggles persist immediately (prefs) but bite at the NEXT session only —
  // the live session's cfg is a construction-time snapshot (spec: carrier toggles).
  mountCarrierStrip(readingsRoot, {
    onToggleCarrier: (id) => {
      const cur = store.get().disabledCarriers;
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      saveDisabledCarriers(next); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ disabledCarriers: next }); // pending only — the live session is untouched
    },
  });
  // The interactive reading key (hover a chip → its measurement geometry on a sample line).
  // Mounted once AFTER the strip (it appends into the strip's <details>); self-contained.
  mountReadingsDiagram(readingsRoot);

  // REINFORCEMENT controls: same pattern as the readings strip — persist immediately (prefs),
  // pending in the store, bite at the NEXT session (sessions snapshot their cfg).
  mountReinforcement(reinforceRoot, {
    onToggleMatchBonus: () => {
      const next = !store.get().matchBonus;
      saveMatchBonus(next); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ matchBonus: next }); // pending only — the live session is untouched
    },
    onSelectCoincidence: (mode) => {
      saveCoincidence(mode); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ coincidence: mode }); // pending only — the live session is untouched
    },
    onSelectUnit: (unit) => {
      saveAggregationUnit(unit); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ aggregationUnit: unit }); // pending only — the live session is untouched
    },
    onSelectInkedFraction: (setting) => {
      saveInkedFraction(setting); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ inkedFraction: setting }); // pending only — the live session is untouched
    },
  });

  // OPTIMIZER pod: same pending/live pattern — persist immediately, bite at the NEXT session.
  mountOptimizerPod(optimizerRoot, {
    onSelectOptimizer: (mode) => {
      saveOptimizer(mode); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ optimizer: mode }); // pending only — the live session is untouched
    },
  });

  // GLOSSARY: static read-only reference. Mounts once (no pending/live state, no callbacks, no
  // per-notify update) — the browser tracks its own fold state, like the Readings strip.
  mountGlossary(glossaryRoot);

  // Sticky selection: the ONLY place selectedId changes besides newSession — a thumbnail click
  // (the reference cell included: it selects via the sentinel REFERENCE_ID like any thumbnail).
  stripRoot.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.traj, .refcell') as HTMLElement | null;
    if (!cell || store.get().loaded) return;
    const id = Number(cell.dataset.id);
    if (!Number.isFinite(id) || id === store.get().selectedId) return;
    mainView = createViewport(); // re-frame the main canvas around the newly selected figure
    store.set({ selectedId: id });
    renderFrame();
  });

  // structural render (only on notify: new seed, mode change, selection, toggle, load)
  store.subscribe((s: AppState) => {
    renderDataPanel(dataRoot, s.loaded ? s.loaded.data : liveData);
    updateControls(controlsRoot, s);
    // pending = the stored toggle set; live = the SESSION's snapshotted cfg (never the pending
    // one), so the strip's pending marks/hint are honest about the running objective
    updateCarrierStrip(readingsRoot, {
      pendingDisabled: new Set(s.disabledCarriers),
      liveDisabled: new Set(s.session.cfg.carriers?.disabled ?? []),
    });
    updateReinforcement(reinforceRoot, {
      pendingMatchBonus: s.matchBonus,
      pendingCoincidence: s.coincidence,
      pendingUnit: s.aggregationUnit,
      pendingInked: s.inkedFraction,
      liveMatchBonus: s.session.cfg.aggregation?.matchBonus ?? true,
      liveCoincidence: coinSettingOf(s.session.cfg),
      liveUnit: unitSettingOf(s.session.cfg),
      liveInked: inkSettingOf(s.session.cfg, s.inkedFraction),
    });
    updateOptimizerPod(optimizerRoot, {
      pending: s.optimizer,
      // the LIVE layer is a fact about the session INSTANCE, never a stored setting
      live: s.session instanceof HopSession ? 'basinhop' : 'multistart',
    });
    updateLibrary(libraryRoot, {
      library: s.library,
      filter: s.libraryFilter,
      sort: s.librarySort,
      archivedRunId: s.archivedRunId,
    });
    caption.textContent = s.loaded
      ? s.loaded.figureSeed < 0
        ? `Loaded — imported figure, scored under the live objective (data seed ${s.loaded.dataSeed})`
        : `Loaded — figure seed ${s.loaded.figureSeed}, data seed ${s.loaded.dataSeed}, ${s.loaded.steps} steps${s.loaded.convergedByCap ? ' (by cap)' : ''}`
      : liveCaption(s); // same live caption at every mode — nothing is cleared at 'done'
  });

  /** The live caption (also frozen as-is at 'done' — persistent-results spec). */
  function liveCaption(s: Readonly<AppState>): string {
    return `figure seed ${s.figureSeed} · data seed ${s.dataSeed} · step ${statusLine(s).steps} · max ${s.maxSteps} steps/trajectory`;
  }

  /** Live status line over ALL trajectories: overall mode + per-status counts. */
  function statusLine(s: Readonly<AppState>): { text: string; steps: number } {
    const trajs = s.session.allTrajectories();
    const steps = trajs.reduce((mx, t) => Math.max(mx, t.steps), 0);
    const n = (st: string): number => trajs.filter((t) => t.status === st).length;
    const parts: string[] = [s.session.status === 'done' ? 'done' : s.mode];
    if (n('running') > 0) parts.push(`${n('running')} live`);
    if (n('plateaued') > 0) parts.push(`${n('plateaued')} converged`);
    if (n('capped') > 0) parts.push(`${n('capped')} capped`);
    return { text: parts.join(' · '), steps };
  }

  function renderFrame(): void {
    const s = store.get();
    if (s.loaded) {
      // a loaded result is static: snap a fresh fixed viewport around it once per render
      const view = updateViewport(createViewport(), s.loaded.figure, posited, 1);
      renderCanvas(canvas, s.loaded.figure, view, { labels: s.loaded.data.labels, frame: posited });
      stripRoot.innerHTML = '';
      renderScorePanel(scoreRoot, {
        breakdown: s.loaded.score,
        steps: s.loaded.steps,
        status: 'loaded',
        // the cfg the LOADED result was scored under (stale snapshots: weight 0, mode 'weak',
        // unit 'carriers', residue 1, inked-fraction weight 0 — the defensive readers)
        coincidenceWeight: coinWeightOf(s.loaded.configSnapshot),
        coincidenceMode: coinModeOf(s.loaded.configSnapshot),
        aggregationUnit: unitOf(s.loaded.configSnapshot),
        matchBonus: matchBonusOf(s.loaded.configSnapshot),
        looksResidue: looksResidueOf(s.loaded.configSnapshot),
        inkedFractionWeight: inkWeightOf(s.loaded.configSnapshot),
      });
      return;
    }
    // STICKY selection drives the display: session.best() is deliberately absent here. The
    // reference cell (sentinel id) displays exactly like a trajectory — figure + full breakdown.
    const all = s.session.allTrajectories();
    const st = statusLine(s);
    if (s.selectedId === REFERENCE_ID && reference) {
      updateViewport(mainView, reference.figure, posited); // same expand-only viewport rule
      renderCanvas(canvas, reference.figure, mainView, { labels: liveData.labels, frame: posited });
      renderScorePanel(scoreRoot, {
        breakdown: reference.breakdown,
        steps: st.steps,
        status: `reference bars (not evolved) · ${st.text}`,
        coincidenceWeight: coinWeightOf(s.session.cfg), // the reference scores under session.cfg
        coincidenceMode: coinModeOf(s.session.cfg),
        aggregationUnit: unitOf(s.session.cfg),
        matchBonus: matchBonusOf(s.session.cfg),
        looksResidue: looksResidueOf(s.session.cfg),
        inkedFractionWeight: inkWeightOf(s.session.cfg),
      });
    } else {
      const sel = s.session.detail(s.selectedId) ?? s.session.detail(all[0]?.id ?? 0);
      if (sel) {
        updateViewport(mainView, sel.figure, posited); // expand-only lerp; never refits
        renderCanvas(canvas, sel.figure, mainView, { labels: liveData.labels, frame: posited });
        renderScorePanel(scoreRoot, {
          breakdown: sel.breakdown,
          steps: st.steps,
          status: st.text,
          coincidenceWeight: coinWeightOf(s.session.cfg),
          coincidenceMode: coinModeOf(s.session.cfg),
          aggregationUnit: unitOf(s.session.cfg),
          matchBonus: matchBonusOf(s.session.cfg),
          looksResidue: looksResidueOf(s.session.cfg),
          inkedFractionWeight: inkWeightOf(s.session.cfg),
        });
      }
    }
    renderTrajStrip(stripRoot, all, stripState, s.selectedId, reference);
  }

  function loop(): void {
    if (!root.isConnected) return; // app torn down (root removed) — stop the rAF loop
    const s = store.get();
    if (s.mode === 'running' && !s.loaded) {
      const session = s.session;
      // hop mode steps fewer times per frame: one L-BFGS iteration ≫ one Adam step in evals
      const perFrame = session instanceof HopSession ? config.basinhop.stepsPerFrame : config.stepsPerFrame;
      for (let i = 0; i < perFrame && session.status !== 'done'; i++) session.step();
      if (session.status === 'done') store.set({ mode: 'done' }); // done-edge: auto-archive + Star arm; display untouched
      // update the caption's live step count without rebuilding the data panel every frame
      caption.textContent = liveCaption(s);
    }
    renderFrame();
    requestAnimationFrame(loop);
  }

  store.set({}); // first structural render
  renderFrame();
  requestAnimationFrame(loop);
}
